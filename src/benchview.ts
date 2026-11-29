// View switches for the test benches (the user's ask, 29 Nov): hide trees and
// buildings, colour every road and wall by how far it stands above the dry
// ground (so levels read at a glance), and cut away everything above a
// height (to look under a deck). Only shown on the benches; changes nothing
// that is built, only how it is drawn.
import * as THREE from 'three';
import type { Course } from './courses/types';

type Box = { x0: number; x1: number; z0: number; z1: number };

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text: string, parent: HTMLElement) => {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  parent.append(e);
  return e;
};

// Height bands above the dry ground (m), and their tints: a road climbing,
// the first level (6.5 m), the second (13 m), anything higher; and below.
const BANDS = `
  vec3 band = vec3(0.0); float k = 0.0;
  if (rel < -1.5) { band = vec3(0.55, 0.35, 0.85); k = 1.0; }
  else if (rel > 18.5) { band = vec3(0.85, 0.15, 0.12); k = 1.0; }
  else if (rel > 12.0) { band = vec3(0.95, 0.5, 0.1); k = 1.0; }
  else if (rel > 5.5) { band = vec3(0.15, 0.5, 0.85); k = 1.0; }
  else if (rel > 1.0) { band = vec3(0.95, 0.8, 0.2); k = smoothstep(1.0, 2.0, rel); }
  diffuseColor.rgb = mix(diffuseColor.rgb, band, k * uLevels * 0.7);
`;

export class BenchView {
  private readonly uLevels = { value: 0 };
  private readonly uGround: { value: THREE.DataTexture | null } = { value: null };
  private readonly uBox = { value: new THREE.Vector4() };
  private clipAt = 0;
  private readonly clipSteps = [0, 20, 12, 6];

  constructor(
    app: HTMLElement,
    private course: Course,
    private renderer: THREE.WebGLRenderer,
    private box: Box,
    private camY: () => { x: number; z: number },
  ) {
    const v = course.benchView;
    if (!v) return;
    const bar = el('div', 'bench-view', '', app);
    const toggle = (label: string, mats: THREE.Material[]) => {
      const b = el('button', 'btn on', label, bar);
      b.addEventListener('click', () => {
        const show = !b.classList.contains('on');
        b.classList.toggle('on', show);
        for (const m of mats) m.visible = show;
      });
    };
    toggle('Trees', v.trees);
    toggle('Buildings', v.buildings);
    const lv = el('button', 'btn', 'Levels', bar);
    lv.addEventListener('click', () => {
      if (!this.uGround.value) this.groundTexture();
      this.uLevels.value = this.uLevels.value ? 0 : 1;
      lv.classList.toggle('on', !!this.uLevels.value);
    });
    const clip = el('button', 'btn', 'Cut: off', bar);
    clip.addEventListener('click', () => {
      this.clipAt = (this.clipAt + 1) % this.clipSteps.length;
      const h = this.clipSteps[this.clipAt];
      clip.textContent = h ? `Cut: ${h} m up` : 'Cut: off';
      clip.classList.toggle('on', !!h);
      this.applyClip();
    });
    for (const m of v.roads) this.patch(m);
  }

  /** Keep the cut at its height over the ground where the camera is. */
  update() {
    if (this.clipSteps[this.clipAt]) this.applyClip();
  }

  private applyClip() {
    const h = this.clipSteps[this.clipAt];
    const v = this.course.benchView;
    if (!h || !v) {
      this.renderer.clippingPlanes = [];
      return;
    }
    const c = this.camY();
    this.renderer.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, -1, 0), v.baseAt(c.x, c.z) + h)];
  }

  /** The dry ground's height over the bench, sampled every few metres, for the level colours. */
  private groundTexture() {
    const v = this.course.benchView!;
    const N = 512;
    const { x0, x1, z0, z1 } = this.box;
    const data = new Float32Array(N * N);
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) data[j * N + i] = v.baseAt(x0 + ((i + 0.5) / N) * (x1 - x0), z0 + ((j + 0.5) / N) * (z1 - z0));
    const t = new THREE.DataTexture(data, N, N, THREE.RedFormat, THREE.FloatType);
    t.needsUpdate = true;
    this.uGround.value = t;
    this.uBox.value.set(x0, z0, x1 - x0, z1 - z0);
  }

  private patch(m: THREE.Material) {
    const prev = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      prev?.call(m, sh, r);
      sh.uniforms.uLevels = this.uLevels;
      sh.uniforms.uGround = this.uGround;
      sh.uniforms.uBox = this.uBox;
      sh.vertexShader = 'varying vec3 vBenchW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vBenchW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader =
        'varying vec3 vBenchW;\nuniform float uLevels;\nuniform sampler2D uGround;\nuniform vec4 uBox;\n' +
        sh.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
  if (uLevels > 0.5) {
    vec2 uv = (vBenchW.xz - uBox.xy) / uBox.zw;
    float rel = vBenchW.y - texture2D(uGround, clamp(uv, 0.0, 1.0)).r;
    ${BANDS}
  }`,
        );
    };
    m.customProgramCacheKey = () => 'bench';
    m.needsUpdate = true;
  }
}
