// Sensor-Darstellungen als Nachbearbeitung über dem fertigen Bild (GLSL, WebGL 2).
import { C } from './util.js';
import { MODES } from './constants.js';

const COMMON = `
uniform sampler2D colorTexture;
uniform float u_time;
in vec2 v_textureCoordinates;
float rand(vec2 co) { return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453); }
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float vignette(vec2 uv, float inner, float outer) {
  vec2 d = uv - 0.5;
  d.x *= czm_viewport.z / czm_viewport.w;
  return smoothstep(outer, inner, length(d));
}
`;

const SHADERS = {
  // Restlichtverstärker: grün, körnig, Röhrenrand.
  nvg: `${COMMON}
void main() {
  vec2 uv = v_textureCoordinates;
  vec3 c = texture(colorTexture, uv).rgb;
  float l = luma(c);
  l = pow(l, 0.75) * 1.7 + 0.04;
  float grain = rand(gl_FragCoord.xy + fract(u_time * 7.3) * 113.0) - 0.5;
  l += grain * 0.22;
  l *= 0.94 + 0.06 * sin(u_time * 30.0);
  float tube = vignette(uv, 0.38, 0.62);
  vec3 g = vec3(0.32, 1.0, 0.36) * clamp(l, 0.0, 1.4) * tube;
  out_FragColor = vec4(g, 1.0);
}`,

  // Wärmebild weiß-heiß: helle, warme Flächen leuchten, kalte versinken.
  flir: `${COMMON}
void main() {
  vec2 uv = v_textureCoordinates;
  vec2 px = 1.0 / czm_viewport.zw;
  vec3 c = texture(colorTexture, uv).rgb;
  float heat = luma(c) * 0.75 + max(c.r - c.b, 0.0) * 0.6;
  // leichte Kantenanhebung wie bei echten Sensoren
  float blur = (luma(texture(colorTexture, uv + vec2(px.x, 0.0)).rgb) + luma(texture(colorTexture, uv - vec2(px.x, 0.0)).rgb)
             + luma(texture(colorTexture, uv + vec2(0.0, px.y)).rgb) + luma(texture(colorTexture, uv - vec2(0.0, px.y)).rgb)) * 0.25;
  heat += (luma(c) - blur) * 1.5;
  heat = smoothstep(0.05, 0.85, heat);
  heat += (rand(gl_FragCoord.xy + u_time) - 0.5) * 0.05;
  out_FragColor = vec4(vec3(heat), 1.0);
}`,

  // Wärmebild mit Ironbow-Palette.
  thermal: `${COMMON}
vec3 ironbow(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 c0 = vec3(0.0, 0.0, 0.06), c1 = vec3(0.22, 0.0, 0.45), c2 = vec3(0.72, 0.04, 0.45);
  vec3 c3 = vec3(0.96, 0.38, 0.05), c4 = vec3(1.0, 0.82, 0.2), c5 = vec3(1.0, 1.0, 0.92);
  if (t < 0.2) return mix(c0, c1, t / 0.2);
  if (t < 0.4) return mix(c1, c2, (t - 0.2) / 0.2);
  if (t < 0.6) return mix(c2, c3, (t - 0.4) / 0.2);
  if (t < 0.8) return mix(c3, c4, (t - 0.6) / 0.2);
  return mix(c4, c5, (t - 0.8) / 0.2);
}
void main() {
  vec2 uv = v_textureCoordinates;
  vec3 c = texture(colorTexture, uv).rgb;
  float heat = luma(c) * 0.8 + max(c.r - c.b, 0.0) * 0.5;
  heat = smoothstep(0.02, 0.9, heat);
  heat += (rand(gl_FragCoord.xy + u_time) - 0.5) * 0.03;
  out_FragColor = vec4(ironbow(heat), 1.0);
}`,

  // Alter Röhrenmonitor: Wölbung, Farbsäume, Zeilen, Rollbalken.
  crt: `${COMMON}
vec2 curve(vec2 uv) {
  uv = uv * 2.0 - 1.0;
  vec2 off = abs(uv.yx) / vec2(5.5, 4.5);
  uv = uv + uv * off * off;
  return uv * 0.5 + 0.5;
}
void main() {
  vec2 uv = curve(v_textureCoordinates);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { out_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float ca = 0.0016;
  vec3 col;
  col.r = texture(colorTexture, uv + vec2(ca, 0.0)).r;
  col.g = texture(colorTexture, uv).g;
  col.b = texture(colorTexture, uv - vec2(ca, 0.0)).b;
  float scan = 0.78 + 0.22 * sin(gl_FragCoord.y * 3.14159);
  float mask = 0.92 + 0.08 * sin(gl_FragCoord.x * 2.094);
  float roll = 1.0 + 0.06 * smoothstep(0.0, 0.04, 0.04 - abs(fract(uv.y - u_time * 0.08) - 0.5));
  col = col * scan * mask * roll * 1.25;
  col = mix(col, col * vec3(0.9, 1.05, 0.95), 0.5);
  col *= vignette(uv, 0.3, 0.78);
  col += (rand(gl_FragCoord.xy + u_time) - 0.5) * 0.04;
  out_FragColor = vec4(col, 1.0);
}`,

  // Schwarzweiß mit harter Kurve und Filmkorn.
  noir: `${COMMON}
void main() {
  vec2 uv = v_textureCoordinates;
  float l = luma(texture(colorTexture, uv).rgb);
  l = smoothstep(0.08, 0.75, l);
  l = pow(l, 1.15);
  l += (rand(gl_FragCoord.xy * 0.5 + fract(u_time) * 57.0) - 0.5) * 0.12;
  l *= vignette(uv, 0.25, 0.75);
  out_FragColor = vec4(vec3(l), 1.0);
}`,
};

export { MODES };

export function createFx(viewer) {
  const stages = {};
  const t0 = performance.now();
  for (const [key, fragmentShader] of Object.entries(SHADERS)) {
    stages[key] = viewer.scene.postProcessStages.add(new C.PostProcessStage({
      name: `wuw_${key}`,
      fragmentShader,
      uniforms: { u_time: () => ((performance.now() - t0) / 1000) % 3600 },
    }));
    stages[key].enabled = false;
  }
  let current = 'normal';
  return {
    get mode() { return current; },
    set(key) {
      if (!MODES.some((m) => m.key === key)) return;
      for (const [k, s] of Object.entries(stages)) s.enabled = k === key;
      current = key;
      document.body.dataset.mode = key;
    },
  };
}
