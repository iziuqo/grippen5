/**
 * bake_terrain.c: offline terrain baker (the game only ships its output).
 *
 * Grows a seamless 82 km fjord landscape the way nature does:
 *   1. tectonic uplift against river incision (stream-power law, implicit solver)
 *   2. glacial widening, which turns V-shaped river valleys into U-shaped fjords
 *   3. droplet erosion for gullies, scree fans and sediment
 *   4. sea-level rise, which floods the valley floors
 *
 * Build and run:  gcc -O3 -march=native -ffast-math bake_terrain.c -lm -o bake && ./bake out.raw
 * Output: N*N records of 5 bytes: height hi, height lo, sky visibility, flow, sediment.
 * tools/pack_terrain.py turns that into the two lossless WebP files the game loads.
 */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define C 1024               /* coarse grid used by the fluvial solver */
#define N 2048               /* final grid */
#define WORLD 81920.0f       /* metres covered by one tile */
#define H_MIN -500.0f        /* encoded height range; keep in sync with config.js */
#define H_MAX 2300.0f

static unsigned rng = 1234567u;
static float rnd(void) { rng ^= rng << 13; rng ^= rng >> 17; rng ^= rng << 5; return (rng >> 8) / 16777216.0f; }
static float clampf(float v, float a, float b) { return v < a ? a : v > b ? b : v; }
static float smooth(float a, float b, float v) { v = clampf((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); }

/* ---- periodic gradient noise ---- */
static float grad(int x, int y, int p, int s, float fx, float fy) {
  x = ((x % p) + p) % p; y = ((y % p) + p) % p;
  unsigned h = (unsigned)x * 374761393u + (unsigned)y * 668265263u + (unsigned)s * 2246822519u;
  h = (h ^ (h >> 13)) * 1274126177u; h ^= h >> 16;
  float a = (h & 0xffff) * (6.2831853f / 65536.0f);
  return cosf(a) * fx + sinf(a) * fy;
}
static float noise(float x, float y, int p, int s) {
  int ix = (int)floorf(x), iy = (int)floorf(y); float fx = x - ix, fy = y - iy;
  float u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  float a = grad(ix, iy, p, s, fx, fy), b = grad(ix + 1, iy, p, s, fx - 1, fy);
  float c = grad(ix, iy + 1, p, s, fx, fy - 1), d = grad(ix + 1, iy + 1, p, s, fx - 1, fy - 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 1.5f;
}
/** Fractal noise over the unit tile, `f` cells at the first octave. */
static float fbm(float u, float v, int f, int oct, int s) {
  float a = 0.5f, r = 0;
  for (int i = 0; i < oct; i++, a *= 0.5f, f *= 2) r += a * noise(u * f, v * f, f, s + i);
  return r;
}

/* ---- 1. fluvial landscape ---- */
static float hc[C * C], uplift[C * C], area[C * C]; static int recv_[C * C], order[C * C], indeg[C * C];
static const int DX[8] = {1,-1,0,0,1,1,-1,-1}, DY[8] = {0,0,1,-1,1,-1,1,-1};

static void fluvial(int steps) {
  const float dx = WORLD / C, dt = 1.0f, K = 0.0024f, M = 0.50f, CREEP = 0.09f, TALUS = 1.15f;
  for (int st = 0; st < steps; st++) {
    memset(indeg, 0, sizeof indeg);
    #pragma omp parallel for
    for (int i = 0; i < C * C; i++) {
      int x = i % C, y = i / C; float best = 0; recv_[i] = i; area[i] = dx * dx;
      for (int k = 0; k < 8; k++) {
        int j = ((y + DY[k] + C) % C) * C + (x + DX[k] + C) % C;
        float s = (hc[i] - hc[j]) / (k < 4 ? dx : dx * 1.41421f);
        if (s > best) best = s, recv_[i] = j;
      }
    }
    for (int i = 0; i < C * C; i++) if (recv_[i] != i) indeg[recv_[i]]++;
    int head = 0, tail = 0;                         /* upstream to downstream order */
    for (int i = 0; i < C * C; i++) if (!indeg[i]) order[tail++] = i;
    while (head < tail) { int i = order[head++], r = recv_[i]; if (r != i) { area[r] += area[i]; if (!--indeg[r]) order[tail++] = r; } }
    for (int q = tail - 1; q >= 0; q--) {           /* downstream to upstream, implicit */
      int i = order[q], r = recv_[i];
      if (uplift[i] <= 0) { hc[i] = 0; continue; }
      float h = hc[i] + uplift[i] * dt;
      if (r != i) {
        float d = (i % C != r % C && i / C != r / C) ? dx * 1.41421f : dx;
        float f = K * dt * powf(area[i], M) / d * 14.0f;
        h = (h + f * hc[r]) / (1 + f);
        if (h > hc[r] + TALUS * d) h = hc[r] + TALUS * d;
      }
      hc[i] = h;
    }
    /* Hillslope creep keeps small gullies from crowding out the big valleys. */
    #pragma omp parallel for
    for (int i = 0; i < C * C; i++) {
      int x = i % C, y = i / C, l = y * C + (x + C - 1) % C, r = y * C + (x + 1) % C, u = ((y + C - 1) % C) * C + x, d = ((y + 1) % C) * C + x;
      area[i] = uplift[i] > 0 ? hc[i] + CREEP * (hc[l] + hc[r] + hc[u] + hc[d] - 4 * hc[i]) : 0;
    }
    memcpy(hc, area, sizeof hc);
  }
}

/* ---- fine grid ---- */
static float h[N * N], sed[N * N], flow[N * N], tmp[N * N], ao[N * N];
#define AT(a, x, y) a[(((y) + N) & (N - 1)) * N + (((x) + N) & (N - 1))]

static float cubic(float a, float b, float c, float d, float t) {
  return b + 0.5f * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}
static void upsample(const float *s, float *o) {
  #pragma omp parallel for
  for (int y = 0; y < N; y++) for (int x = 0; x < N; x++) {
    float fx = x * (float)C / N, fy = y * (float)C / N; int ix = (int)fx, iy = (int)fy; float r[4];
    for (int j = 0; j < 4; j++) { const float *w = s + ((iy + j - 1 + C) % C) * C;
      r[j] = cubic(w[(ix - 1 + C) % C], w[ix], w[(ix + 1) % C], w[(ix + 2) % C], fx - ix); }
    o[y * N + x] = cubic(r[0], r[1], r[2], r[3], fy - iy);
  }
}
static void blur(float *a, int passes) {
  for (int p = 0; p < passes; p++) {
    #pragma omp parallel for
    for (int y = 0; y < N; y++) for (int x = 0; x < N; x++)
      AT(tmp, x, y) = (4 * AT(a, x, y) + 2 * (AT(a, x + 1, y) + AT(a, x - 1, y) + AT(a, x, y + 1) + AT(a, x, y - 1))
        + AT(a, x + 1, y + 1) + AT(a, x - 1, y - 1) + AT(a, x + 1, y - 1) + AT(a, x - 1, y + 1)) / 16;
    memcpy(a, tmp, sizeof tmp);
  }
}

/* ---- 3. droplet erosion ---- */
static void droplets(int count) {
  const float cell = WORLD / N;
  for (int n = 0; n < count; n++) {
    float x = rnd() * N, y = rnd() * N, dx = 0, dy = 0, sp = 1, water = 1, load = 0;
    for (int life = 0; life < 70; life++) {
      int ix = (int)floorf(x), iy = (int)floorf(y); float u = x - ix, v = y - iy;
      float a = AT(h, ix, iy), b = AT(h, ix + 1, iy), c = AT(h, ix, iy + 1), d = AT(h, ix + 1, iy + 1);
      float gx = ((b - a) * (1 - v) + (d - c) * v) / cell, gy = ((c - a) * (1 - u) + (d - b) * u) / cell;
      float hh = (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
      dx = dx * 0.12f - gx * 0.88f; dy = dy * 0.12f - gy * 0.88f;
      float l = sqrtf(dx * dx + dy * dy); if (l < 1e-5f) break; dx /= l; dy /= l;
      float nx = x + dx, ny = y + dy; int jx = (int)floorf(nx), jy = (int)floorf(ny); float s = nx - jx, t = ny - jy;
      float nh = (AT(h, jx, jy) * (1 - s) + AT(h, jx + 1, jy) * s) * (1 - t) + (AT(h, jx, jy + 1) * (1 - s) + AT(h, jx + 1, jy + 1) * s) * t;
      float dh = nh - hh, cap = fmaxf(-dh / cell, 0.008f) * sp * water * 9.0f, amt;
      if (load > cap || dh > 0) amt = -(dh > 0 ? fminf(dh, load) : (load - cap) * 0.12f);
      else amt = fminf((cap - load) * 0.28f, -dh);
      load += amt;
      AT(h, ix, iy) -= amt * (1 - u) * (1 - v); AT(h, ix + 1, iy) -= amt * u * (1 - v);
      AT(h, ix, iy + 1) -= amt * (1 - u) * v;   AT(h, ix + 1, iy + 1) -= amt * u * v;
      if (amt < 0) AT(sed, ix, iy) -= amt;
      AT(flow, ix, iy) += water;
      sp = sqrtf(fmaxf(sp * sp - dh * 0.05f, 0.01f)); if (sp > 6) sp = 6; water *= 0.975f; x = nx; y = ny;
      if (nh < -30) break;
    }
  }
}

/** Fraction of the sky hemisphere that each cell can see (large-scale ambient occlusion). */
static void sky_visibility(void) {
  const float cell = WORLD / N;
  #pragma omp parallel for
  for (int y = 0; y < N; y++) for (int x = 0; x < N; x++) {
    float vis = 0, h0 = fmaxf(AT(h, x, y), 0);
    for (int k = 0; k < 16; k++) {
      float a = k * 0.3926991f, cx = cosf(a), cy = sinf(a), m = 0;
      for (float r = 1; r < 70; r *= 1.35f) { float t = (AT(h, x + (int)lroundf(cx * r), y + (int)lroundf(cy * r)) - h0) / (r * cell); if (t > m) m = t; }
      vis += 1 / (1 + m * m);
    }
    AT(ao, x, y) = vis / 16;
  }
}

int main(int argc, char **argv) {
  /* Uplift: a broad mountain spine, an outer skerry belt and open sea. */
  #pragma omp parallel for
  for (int i = 0; i < C * C; i++) {
    float u = (i % C) / (float)C, v = (i / C) / (float)C;
    float wx = u + 0.05f * fbm(u, v, 3, 4, 40), wy = v + 0.05f * fbm(u, v, 3, 4, 50);
    float land = fbm(wx, wy, 3, 6, 7) + 0.21f;
    /* Fjord network: winding zero-lines of a second noise field stay at sea level, so rivers cut back from them. */
    float fx = u + 0.018f * fbm(u, v, 12, 3, 60), fy = v + 0.018f * fbm(u, v, 12, 3, 65);
    float fjord = fabsf(fbm(fx, fy, 4, 2, 200));
    if (fjord < 0.0055f + 0.01f * (0.5f + fbm(u, v, 6, 2, 210))) land = -1;
    float up = smooth(-0.02f, 0.30f, land);
    float hard = 0.55f + 0.9f * smooth(-0.35f, 0.4f, fbm(u, v, 9, 3, 77));
    uplift[i] = land > -0.02f ? (0.12f + 1.35f * up) * hard * 6.0f : 0;
    hc[i] = land > -0.02f ? 30 * (fbm(u, v, 24, 6, 90) + 0.6f) : 0;
  }
  fluvial(700);
  float top = 0; for (int i = 0; i < C * C; i++) if (hc[i] > top) top = hc[i];
  fprintf(stderr, "fluvial peak %.0f\n", top);
  for (int i = 0; i < C * C; i++) hc[i] *= 2350.0f / top;
  upsample(hc, h);

  /* 2. Glacial widening: valley floors relax towards a broad smooth trough. */
  static float low[N * N]; memcpy(low, h, sizeof h); blur(low, 70);
  #pragma omp parallel for
  for (int i = 0; i < N * N; i++) {
    float u = (i % N) / (float)N, v = (i / N) / (float)N;
    float sea = smooth(3, 40, h[i]);
    float trough = fminf(h[i], low[i] - 330.0f);
    float k = smooth(900, 150, low[i]) * sea;
    h[i] += (trough - h[i]) * k * 0.55f;
    /* Crags: ridged detail that grows with altitude. */
    float r = 1 - fabsf(fbm(u, v, 96, 5, 120)) * 3.2f;
    h[i] += (r * 85 - 45) * smooth(120, 1300, h[i]) + fbm(u, v, 160, 4, 150) * 38 * smooth(20, 300, h[i]);
  }
  /* 4a. Flood: drop the land and give the sea floor a believable shelf. */
  for (int i = 0; i < N * N; i++) { h[i] = h[i] - 215; if (h[i] < 0) h[i] = h[i] * 1.0f - 6; }
  droplets(5200000);
  for (int pass = 0; pass < 1; pass++) {            /* soften single-cell spikes only */
    memcpy(low, h, sizeof h); blur(low, 1);
    for (int i = 0; i < N * N; i++) { float d = h[i] - low[i]; if (fabsf(d) > 14) h[i] = low[i] + (d > 0 ? 14 : -14); }
  }
  sky_visibility(); blur(flow, 1); blur(sed, 2);

  FILE *f = fopen(argc > 1 ? argv[1] : "out.raw", "wb"); float mx = -1e9, mn = 1e9; long wet = 0;
  for (int i = 0; i < N * N; i++) {
    if (h[i] > mx) mx = h[i]; if (h[i] < mn) mn = h[i]; wet += h[i] < 0;
    unsigned e = (unsigned)(clampf((h[i] - H_MIN) / (H_MAX - H_MIN), 0, 1) * 65535.0f + 0.5f);
    unsigned char o[5] = { e >> 8, e & 255, (unsigned char)(ao[i] * 255),
      (unsigned char)(clampf(logf(1 + flow[i]) / 7.5f, 0, 1) * 255), (unsigned char)(clampf(sed[i] / 30.0f, 0, 1) * 255) };
    fwrite(o, 1, 5, f);
  }
  fclose(f); fprintf(stderr, "range %.0f..%.0f m, water %.0f%%\n", mn, mx, 100.0 * wet / (N * (double)N)); return 0;
}
