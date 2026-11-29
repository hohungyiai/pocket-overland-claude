import * as THREE from 'three';

// A free camera for looking a map over, and pins for marking what is wrong
// on it. The user's ask (29 Nov 2026): fly round the nose test bench and
// the other test maps to look at a case up close, and mark a problem where
// it is instead of sending screenshots. Each pin keeps the point it was
// dropped on, the camera's view and the build it was seen on, so the same
// view can be drawn again on any build. Pins are kept on the phone and go
// out as a code (or a link) pasted into the chat; the site has no server.
//
// Touch: drag anywhere to look; hold the arrows (bottom left) to move and
// UP / DOWN (bottom right) to rise and sink. Keyboard: WASD or arrows, E or
// space up, Q or C down, Shift faster; drag the mouse to look.
// URL: ?fly=1 shows the Fly button; ?fly=x,y,z,yaw,pitch opens flying
// there; ?pins=CODE loads pins (and flies to the first).

export type FlySpot = { id: string; label: string; x: number; z: number };
export type Pin = { n: number; x: number; y: number; z: number; note: string; cam: [number, number, number, number, number]; build: string; at: string };

type Opts = {
  app: HTMLElement;
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  courseId: string;
  build: string;
  /** Ground (or road) height, to keep the camera above it and to pace it. */
  heightAt: (x: number, z: number) => number;
  /** Places to jump to (the test bench's cases). */
  spots?: FlySpot[];
  /** Called when flying starts or stops (the game hides its driving controls). */
  onToggle?: (on: boolean) => void;
};

const r2 = (v: number) => Math.round(v * 100) / 100;
const b64url = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));

/** Pins as a code for the chat: the course, the build and each pin, rounded to the centimetre. */
export const encodePins = (course: string, build: string, pins: Pin[]) =>
  'P1.' + b64url(JSON.stringify({ c: course, b: build, p: pins.map((p) => [p.n, r2(p.x), r2(p.y), r2(p.z), p.note, p.cam.map(r2), p.build, p.at]) }));

export const decodePins = (code: string): { course: string; build: string; pins: Pin[] } | null => {
  try {
    const m = code.trim().match(/P1\.([A-Za-z0-9_-]+)/);
    if (!m) return null;
    const j = JSON.parse(unb64url(m[1]));
    const pins: Pin[] = (j.p as unknown[][]).map((a) => ({
      n: +(a[0] as number),
      x: +(a[1] as number),
      y: +(a[2] as number),
      z: +(a[3] as number),
      note: String(a[4] ?? ''),
      cam: (a[5] as number[]).map(Number) as Pin['cam'],
      build: String(a[6] ?? ''),
      at: String(a[7] ?? ''),
    }));
    return { course: String(j.c), build: String(j.b), pins };
  } catch {
    return null;
  }
};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = '', parent?: HTMLElement) => {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  parent?.append(e);
  return e;
};

export class FlyCam {
  active = false;
  readonly pos = new THREE.Vector3();
  yaw = 0;
  pitch = -0.35;
  private fast = false;
  private pinMode = false;
  private keys = new Set<string>();
  private held = { f: 0, s: 0, u: 0 };
  private pins: Pin[] = [];
  private markers = new THREE.Group();
  private readonly ray = new THREE.Raycaster();
  private readonly ui: HTMLElement;
  private readonly bar: HTMLElement;
  private readonly list: HTMLElement;
  private readonly note: HTMLElement;
  private readonly btnPin: HTMLButtonElement;
  private readonly btnList: HTMLButtonElement;
  private readonly btnFast: HTMLButtonElement;
  readonly button: HTMLButtonElement;
  private toastTimer = 0;
  private readonly toastEl: HTMLElement;
  private readonly key: string;

  constructor(private o: Opts) {
    this.key = `po.pins.${o.courseId}`;
    this.markers.renderOrder = 999;
    o.scene.add(this.markers);
    try {
      const saved = JSON.parse(localStorage.getItem(this.key) ?? '[]');
      if (Array.isArray(saved)) this.pins = saved;
    } catch {
      /* (No storage in this tab: pins live only until it closes.) */
    }

    this.button = el('button', 'btn flybtn', 'Fly', o.app);
    // (On the click, not the touch: switched on the touch, the bar came up
    // under the finger and the click that followed pressed what was there.)
    this.button.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.button.addEventListener('click', () => this.toggle(!this.active));

    // The layer that takes the drag to look and the tap to pin.
    this.ui = el('div', 'fly', '', o.app);
    this.ui.hidden = true;
    const look = el('div', 'fly-look', '', this.ui);
    let drag: { id: number; x: number; y: number; x0: number; y0: number; t: number } | null = null;
    look.addEventListener('pointerdown', (e) => {
      if (drag) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: performance.now() };
      look.setPointerCapture(e.pointerId);
    });
    look.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      // (A drag across the screen turns the view half round.)
      const s = Math.PI / Math.max(300, innerWidth);
      this.yaw += (e.clientX - drag.x) * s;
      this.pitch = THREE.MathUtils.clamp(this.pitch - (e.clientY - drag.y) * s, -1.55, 1.4);
      drag.x = e.clientX;
      drag.y = e.clientY;
    });
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const tap = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 10 && performance.now() - drag.t < 500;
      drag = null;
      if (tap && this.pinMode) this.dropPin(e.clientX, e.clientY);
    };
    look.addEventListener('pointerup', up);
    look.addEventListener('pointercancel', up);

    // Hold-to-move pads.
    const pad = el('div', 'fly-pad', '', this.ui);
    const hold = (label: string, cls: string, parent: HTMLElement, set: (v: number) => void) => {
      const b = el('button', `btn ${cls}`, label, parent);
      const on = (e: PointerEvent) => {
        e.stopPropagation();
        e.preventDefault();
        b.setPointerCapture(e.pointerId);
        b.classList.add('on');
        set(1);
      };
      const off = () => {
        b.classList.remove('on');
        set(0);
      };
      b.addEventListener('pointerdown', on);
      b.addEventListener('pointerup', off);
      b.addEventListener('pointercancel', off);
      b.addEventListener('lostpointercapture', off);
      return b;
    };
    hold('▲', 'fly-f', pad, (v) => (this.held.f = v));
    hold('◀', 'fly-l', pad, (v) => (this.held.s = -v));
    hold('▶', 'fly-r', pad, (v) => (this.held.s = v));
    hold('▼', 'fly-b', pad, (v) => (this.held.f = -v));
    const lift = el('div', 'fly-lift', '', this.ui);
    hold('UP', 'fly-u', lift, (v) => (this.held.u = v));
    hold('DOWN', 'fly-d', lift, (v) => (this.held.u = -v));

    // The top bar: jump to a case, pin, pins, speed.
    this.bar = el('div', 'fly-bar', '', this.ui);
    this.btnPin = el('button', 'btn', 'Pin', this.bar);
    this.btnPin.addEventListener('click', () => {
      this.pinMode = !this.pinMode;
      this.btnPin.classList.toggle('on', this.pinMode);
      if (this.pinMode) this.toast('Tap the problem to pin it');
    });
    this.btnList = el('button', 'btn', 'Pins', this.bar);
    this.btnList.addEventListener('click', () => {
      this.list.hidden = !this.list.hidden;
      if (!this.list.hidden) this.drawList();
    });
    this.btnFast = el('button', 'btn', 'Slow', this.bar);
    this.btnFast.addEventListener('click', () => {
      this.fast = !this.fast;
      this.btnFast.textContent = this.fast ? 'Fast' : 'Slow';
    });

    this.list = el('div', 'fly-list', '', this.ui);
    this.list.hidden = true;
    this.note = el('div', 'fly-note', '', this.ui);
    this.note.hidden = true;
    this.toastEl = el('div', 'fly-toast', '', this.ui);
    this.toastEl.hidden = true;

    window.addEventListener('keydown', (e) => {
      if (!this.active || (e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.keys.add(e.key.toLowerCase());
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
    this.drawMarkers();
    if (o.spots) this.setSpots(o.spots);
  }

  /** The places to jump to (they may come after the camera is made). */
  setSpots(spots: FlySpot[]) {
    this.o.spots = spots;
    this.bar.querySelector('.fly-go')?.remove();
    if (!spots.length) return;
    const sel = el('select', 'fly-go', '');
    this.bar.prepend(sel);
    el('option', '', 'Go to…', sel);
    for (const s of spots) {
      const op = el('option', '', `${s.id}: ${s.label}`, sel);
      op.value = s.id;
    }
    sel.addEventListener('change', () => {
      const s = spots.find((q) => q.id === sel.value);
      sel.selectedIndex = 0;
      if (s) this.lookAt(s.x, this.o.heightAt(s.x, s.z), s.z, 14);
    });
  }

  /** Starts (or stops) flying; the camera starts where it is now. */
  toggle(on: boolean) {
    if (on === this.active) return;
    this.active = on;
    this.ui.hidden = !on;
    this.button.classList.toggle('on', on);
    this.button.textContent = on ? 'Drive' : 'Fly';
    this.markers.visible = on;
    if (on) {
      const c = this.o.camera;
      this.pos.copy(c.position);
      const d = new THREE.Vector3();
      c.getWorldDirection(d);
      this.yaw = Math.atan2(d.x, -d.z);
      this.pitch = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1));
    } else {
      this.pinMode = false;
      this.btnPin.classList.remove('on');
      this.list.hidden = this.note.hidden = true;
      this.keys.clear();
      this.held = { f: 0, s: 0, u: 0 };
    }
    this.o.onToggle?.(on);
  }

  /** Flies to a view: [x, y, z, yaw, pitch]. */
  view(v: readonly number[]) {
    if (!this.active) this.toggle(true);
    this.pos.set(v[0], v[1], v[2]);
    this.yaw = v[3];
    this.pitch = v[4];
  }

  /** Flies to look down at a point from `dist` m off, from the south-east. */
  lookAt(x: number, y: number, z: number, dist: number) {
    if (!this.active) this.toggle(true);
    const yaw = -Math.PI / 4, pitch = -0.6;
    const h = Math.cos(pitch) * dist;
    this.pos.set(x - Math.sin(yaw) * h, y - Math.sin(pitch) * dist, z + Math.cos(yaw) * h);
    this.yaw = yaw;
    this.pitch = pitch;
  }

  /** Each frame while flying: moves and aims the camera. */
  update(dt: number) {
    const k = this.keys;
    const f = this.held.f + (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0);
    const s = this.held.s + (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0);
    const u = this.held.u + (k.has('e') || k.has(' ') ? 1 : 0) - (k.has('q') || k.has('c') ? 1 : 0);
    const ground = this.o.heightAt(this.pos.x, this.pos.z);
    const above = Math.max(0, this.pos.y - (ground === ground ? ground : 0));
    // (Slow near the road, to creep up on a kerb; quicker the higher up.)
    const speed = Math.min(60, 2 + above * 0.8) * (this.fast || k.has('shift') ? 4 : 1);
    const fx = Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    this.pos.x += (fx * f + -fz * s) * speed * dt;
    this.pos.z += (fz * f + fx * s) * speed * dt;
    this.pos.y += u * Math.max(1.5, speed * 0.6) * dt;
    const c = this.o.camera;
    c.position.copy(this.pos);
    c.rotation.set(this.pitch, -this.yaw, 0, 'YXZ');
  }

  private viewNow(): Pin['cam'] {
    return [r2(this.pos.x), r2(this.pos.y), r2(this.pos.z), Math.round(this.yaw * 1000) / 1000, Math.round(this.pitch * 1000) / 1000];
  }

  private dropPin(cx: number, cy: number) {
    const ndc = new THREE.Vector2((cx / innerWidth) * 2 - 1, -(cy / innerHeight) * 2 + 1);
    this.ray.setFromCamera(ndc, this.o.camera);
    this.markers.visible = false;
    const hit = this.ray.intersectObjects(this.o.scene.children, true).find((h) => (h.object as THREE.Mesh).isMesh && h.object.visible);
    this.markers.visible = true;
    if (!hit) return this.toast('Nothing there to pin: tap the road or the ground');
    const n = this.pins.reduce((m, p) => Math.max(m, p.n), 0) + 1;
    const pin: Pin = { n, x: r2(hit.point.x), y: r2(hit.point.y), z: r2(hit.point.z), note: '', cam: this.viewNow(), build: this.o.build, at: new Date().toISOString().slice(0, 16) };
    this.pins.push(pin);
    this.save();
    this.drawMarkers();
    this.pinMode = false;
    this.btnPin.classList.remove('on');
    this.askNote(pin);
  }

  private askNote(pin: Pin) {
    const p = this.note;
    p.replaceChildren();
    el('b', '', `Pin ${pin.n}: what is wrong here?`, p);
    const input = el('input', 'fly-input', '', p) as HTMLInputElement;
    input.placeholder = 'e.g. green gap at the tip';
    input.value = pin.note;
    const row = el('div', 'fly-row', '', p);
    const done = () => {
      pin.note = input.value.trim();
      this.save();
      p.hidden = true;
      if (!this.list.hidden) this.drawList();
      this.toast(`Pin ${pin.n} saved`);
    };
    el('button', 'btn primary', 'Save', row).addEventListener('click', done);
    el('button', 'btn', 'Remove pin', row).addEventListener('click', () => {
      this.remove(pin.n);
      p.hidden = true;
    });
    input.addEventListener('keydown', (e) => e.key === 'Enter' && done());
    p.hidden = false;
    input.focus();
  }

  private remove(n: number) {
    this.pins = this.pins.filter((q) => q.n !== n);
    this.save();
    this.drawMarkers();
    if (!this.list.hidden) this.drawList();
  }

  private drawList() {
    const p = this.list;
    p.replaceChildren();
    el('b', '', this.pins.length ? `${this.pins.length} pin${this.pins.length > 1 ? 's' : ''}` : 'No pins yet: tap Pin, then the problem', p);
    for (const pin of this.pins) {
      const row = el('div', 'fly-item', '', p);
      el('span', '', `${pin.n}. ${pin.note || '(no note)'}`, row);
      el('button', 'btn', 'Go', row).addEventListener('click', () => this.view(pin.cam));
      el('button', 'btn', 'Edit', row).addEventListener('click', () => this.askNote(pin));
      el('button', 'btn', '✕', row).addEventListener('click', () => this.remove(pin.n));
    }
    if (!this.pins.length) return;
    const row = el('div', 'fly-row', '', p);
    el('button', 'btn primary', 'Copy pins for chat', row).addEventListener('click', () => this.copy());
    const clear = el('button', 'btn', 'Clear all', row);
    let armed = false;
    clear.addEventListener('click', () => {
      if (!armed) {
        armed = true;
        clear.textContent = 'Tap again to clear';
        return;
      }
      this.pins = [];
      this.save();
      this.drawMarkers();
      this.drawList();
    });
  }

  /** The pins as a link to paste into the chat (it opens the same views). */
  link() {
    const q = new URLSearchParams({ course: this.o.courseId, fly: '1', pins: encodePins(this.o.courseId, this.o.build, this.pins) });
    return `${location.origin}${location.pathname}?${q}`;
  }

  private copy() {
    const text = this.link();
    const shown = () => {
      // (Where the phone will not let a page copy: the link shown to copy by hand.)
      const p = this.note;
      p.replaceChildren();
      el('b', '', 'Copy this and paste it in the chat', p);
      const t = el('textarea', 'fly-input', '', p) as HTMLTextAreaElement;
      t.value = text;
      t.rows = 4;
      el('button', 'btn', 'Close', p).addEventListener('click', () => (p.hidden = true));
      p.hidden = false;
      t.focus();
      t.select();
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => this.toast('Copied: paste it in the chat'), shown);
    else shown();
  }

  /** Adds pins from a code or link (as numbered new pins after any kept here); flies to the first. */
  load(code: string) {
    const d = decodePins(code);
    if (!d || !d.pins.length) return false;
    let n = this.pins.reduce((m, p) => Math.max(m, p.n), 0);
    const have = new Set(this.pins.map((p) => `${p.x},${p.y},${p.z},${p.note}`));
    const add = d.pins.filter((p) => !have.has(`${p.x},${p.y},${p.z},${p.note}`)).map((p) => ({ ...p, n: ++n }));
    this.pins.push(...add);
    this.save();
    this.drawMarkers();
    this.view(d.pins[0].cam);
    this.toast(`${d.pins.length} pin${d.pins.length > 1 ? 's' : ''} from build ${d.build}`);
    return true;
  }

  private save() {
    try {
      localStorage.setItem(this.key, JSON.stringify(this.pins));
    } catch {
      /* (Kept for this visit only.) */
    }
  }

  private drawMarkers() {
    for (const m of [...this.markers.children]) {
      this.markers.remove(m);
      const s = m as THREE.Sprite;
      s.material?.map?.dispose();
      s.material?.dispose();
    }
    for (const p of this.pins) {
      const cv = document.createElement('canvas');
      cv.width = cv.height = 64;
      const g = cv.getContext('2d')!;
      g.fillStyle = '#e0303a';
      g.beginPath();
      g.arc(32, 26, 22, 0, Math.PI * 2);
      g.moveTo(18, 42);
      g.lineTo(32, 63);
      g.lineTo(46, 42);
      g.fill();
      g.fillStyle = '#fff';
      g.font = 'bold 24px sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(p.n), 32, 27);
      const mat = new THREE.SpriteMaterial({ map: Object.assign(new THREE.CanvasTexture(cv), { colorSpace: THREE.SRGBColorSpace }), depthTest: false, sizeAttenuation: false, fog: false, toneMapped: false });
      const s = new THREE.Sprite(mat);
      // (Its point at the pinned spot.)
      s.center.set(0.5, 0);
      s.scale.set(0.08, 0.08, 1);
      s.position.set(p.x, p.y, p.z);
      s.renderOrder = 999;
      this.markers.add(s);
    }
    this.markers.visible = this.active;
  }

  private toast(text: string) {
    this.toastEl.textContent = text;
    this.toastEl.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (this.toastEl.hidden = true), 2500);
  }
}
