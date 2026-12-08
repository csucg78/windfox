const SVG_NS = 'http://www.w3.org/2000/svg';

// 7-segment beveled polygon geometry (viewBox 0 0 32 48, right margin for dp/deg)
const SEG7_POLYS = {
  a: '6,4 22,4 24,6 21,8 7,8 4,6',
  b: '25,7 25,22 23,23.5 21,21.5 21,9 23.5,6.5',
  c: '25,26 25,41 23.5,42.5 21,40 21,27 23,25',
  d: '7,40 21,40 24,42 22,44 6,44 4,42',
  e: '3,26 5,25 7,27 7,40 4.5,42.5 3,41',
  f: '3,7 4.5,6.5 7,9 7,21.5 5,23.5 3,22',
  g: '6,22.2 22,22.2 23.6,24 22,25.8 6,25.8 4.4,24',
};

const SEG7_MAP = {
  '0': ['a', 'b', 'c', 'd', 'e', 'f'],
  '1': ['b', 'c'],
  '2': ['a', 'b', 'g', 'e', 'd'],
  '3': ['a', 'b', 'c', 'd', 'g'],
  '4': ['f', 'g', 'b', 'c'],
  '5': ['a', 'f', 'g', 'c', 'd'],
  '6': ['a', 'f', 'g', 'e', 'd', 'c'],
  '7': ['a', 'b', 'c'],
  '8': ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
  '9': ['a', 'b', 'c', 'f', 'g', 'd'],
  '-': ['g'],
  ' ': [],
};

// 14-segment starburst beveled polygon geometry (viewBox 0 0 32 48)
const SEG14_POLYS = {
  a: '6,4 26,4 27.5,5.5 24.5,8 7.5,8 4.5,5.5',
  b: '28.5,6.5 28.5,22 26.5,23.5 24.5,21.5 24.5,9 27,6.5',
  c: '28.5,26 28.5,41.5 27,42.5 24.5,40 24.5,27 26.5,25',
  d: '7.5,40 24.5,40 27.5,42.5 26,44 6,44 4.5,42.5',
  e: '3.5,26 5.5,25 7.5,27 7.5,40 5,42.5 3.5,41.5',
  f: '3.5,6.5 5,6.5 7.5,9 7.5,21.5 5.5,23.5 3.5,22',
  g1: '6,22.3 15,22.3 15.6,24 15,25.7 6,25.7 4.5,24',
  g2: '17,22.3 26,22.3 27.5,24 26,25.7 17,25.7 16.4,24',
  h: '8.5,9.5 11.2,9.5 14.8,19.5 14.8,21.5 12.2,21.5 8.5,11.5',
  j: '14.5,9 17.5,9 17.5,21.5 16,22.8 14.5,21.5',
  k: '20.8,9.5 23.5,9.5 23.5,11.5 19.8,21.5 17.2,21.5 17.2,19.5',
  l: '12.2,26.5 14.8,26.5 14.8,28.5 11.2,38.5 8.5,38.5 8.5,36.5',
  m: '14.5,26.5 16,25.2 17.5,26.5 17.5,39 14.5,39',
  n: '17.2,26.5 19.8,26.5 23.5,36.5 23.5,38.5 20.8,38.5 17.2,28.5',
};

const SEG14_MAP = {
  A: ['a', 'b', 'c', 'e', 'f', 'g1', 'g2'],
  B: ['a', 'b', 'c', 'd', 'j', 'm', 'g2'],
  C: ['a', 'd', 'e', 'f'],
  D: ['a', 'b', 'c', 'd', 'j', 'm'],
  E: ['a', 'd', 'e', 'f', 'g1', 'g2'],
  F: ['a', 'e', 'f', 'g1'],
  G: ['a', 'c', 'd', 'e', 'f', 'g2'],
  H: ['b', 'c', 'e', 'f', 'g1', 'g2'],
  I: ['a', 'd', 'j', 'm'],
  J: ['b', 'c', 'd', 'e'],
  K: ['e', 'f', 'g1', 'k', 'n'],
  L: ['d', 'e', 'f'],
  M: ['b', 'c', 'e', 'f', 'h', 'k'],
  N: ['b', 'c', 'e', 'f', 'h', 'n'],
  O: ['a', 'b', 'c', 'd', 'e', 'f'],
  P: ['a', 'b', 'e', 'f', 'g1', 'g2'],
  Q: ['a', 'b', 'c', 'd', 'e', 'f', 'n'],
  R: ['a', 'b', 'e', 'f', 'g1', 'g2', 'n'],
  S: ['a', 'c', 'd', 'f', 'g1', 'g2'],
  T: ['a', 'j', 'm'],
  U: ['b', 'c', 'd', 'e', 'f'],
  V: ['e', 'f', 'k', 'l'],
  W: ['b', 'c', 'e', 'f', 'l', 'n'],
  X: ['h', 'k', 'l', 'n'],
  Y: ['h', 'k', 'm'],
  Z: ['a', 'd', 'k', 'l'],
  '0': ['a', 'b', 'c', 'd', 'e', 'f', 'k', 'l'],
  '1': ['b', 'c', 'k'],
  '2': ['a', 'b', 'd', 'e', 'g1', 'g2'],
  '3': ['a', 'b', 'c', 'd', 'g2'],
  '4': ['b', 'c', 'f', 'g1', 'g2'],
  '5': ['a', 'c', 'd', 'f', 'g1', 'g2'],
  '6': ['a', 'c', 'd', 'e', 'f', 'g1', 'g2'],
  '7': ['a', 'b', 'c'],
  '8': ['a', 'b', 'c', 'd', 'e', 'f', 'g1', 'g2'],
  '9': ['a', 'b', 'c', 'd', 'f', 'g1', 'g2'],
  '/': ['k', 'l'],
  '-': ['g1', 'g2'],
  '+': ['g1', 'g2', 'j', 'm'],
  ' ': [],
};

const EMPTY_SEG_SET = new Set();
const SEG7_SETS = Object.fromEntries(
  Object.entries(SEG7_MAP).map(([k, v]) => [k, new Set(v)])
);
const SEG14_SETS = Object.fromEntries(
  Object.entries(SEG14_MAP).map(([k, v]) => [k, new Set(v)])
);

function createSvgElement(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

/**
 * 1980s beveled SVG 7-segment & 14-segment LED/VFD display renderer.
 * Renders unlit ghost segments at low opacity and updates DOM only when text changes.
 */
export class SegmentDisplay {
  /**
   * @param {HTMLElement} container
   * @param {Object} [options]
   * @param {'7seg'|'14seg'} [options.mode='7seg']
   * @param {number} [options.length=4] Fixed character cell count.
   * @param {string} [options.initialText='']
   * @param {boolean} [options.showDegreeDot=false] Include a degree dot indicator on 7-seg cells.
   */
  constructor(container, options = {}) {
    const {
      mode = '7seg',
      length = 4,
      initialText = '',
      showDegreeDot = false,
    } = options;

    this.container = container;
    this.mode = mode;
    this.length = length;
    this._lastText = null;
    this._cells = [];
    this._slots = Array.from({ length }, () => ({ ch: ' ', dp: false, deg: false }));

    this.container.classList.add('seg-display', `seg-${mode}`);
    this.container.innerHTML = '';

    const polys = mode === '7seg' ? SEG7_POLYS : SEG14_POLYS;

    for (let i = 0; i < length; i++) {
      const svg = createSvgElement('svg', {
        viewBox: '0 0 32 48',
        class: 'seg-cell',
        'aria-hidden': 'true',
      });

      const segList = [];
      for (const [segId, points] of Object.entries(polys)) {
        const poly = createSvgElement('polygon', {
          points,
          class: 'seg-poly',
        });
        svg.appendChild(poly);
        segList.push({ id: segId, el: poly, on: false });
      }

      const dp = createSvgElement('circle', {
        cx: mode === '7seg' ? 28.5 : 29.8,
        cy: 42,
        r: mode === '7seg' ? 2.1 : 1.9,
        class: 'seg-poly seg-dot',
      });
      svg.appendChild(dp);

      let deg = null;
      if (mode === '7seg' && showDegreeDot) {
        deg = createSvgElement('circle', {
          cx: 28.5,
          cy: 7,
          r: 2.3,
          class: 'seg-poly seg-dot',
        });
        svg.appendChild(deg);
      }

      this.container.appendChild(svg);
      this._cells.push({
        segList,
        dp,
        deg,
        lastCh: null,
        lastDp: false,
        lastDeg: false,
      });
    }

    if (initialText) {
      this.setText(initialText);
    }
  }

  /**
   * Updates the displayed characters & inline decimal/degree indicators.
   * Short-circuits unchanged strings and unchanged individual cells.
   * @param {string} rawText
   */
  setText(rawText) {
    const text = String(rawText ?? '');
    if (text === this._lastText) {
      return;
    }
    this._lastText = text;
    this.container.setAttribute('aria-label', text.trim());

    const slots = this._slots;
    let slotIdx = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '.' && slotIdx > 0) {
        slots[slotIdx - 1].dp = true;
      } else if (ch === '°' && slotIdx > 0) {
        slots[slotIdx - 1].deg = true;
      } else if (slotIdx < this.length) {
        slots[slotIdx].ch = ch.toUpperCase();
        slots[slotIdx].dp = false;
        slots[slotIdx].deg = false;
        slotIdx++;
      }
    }

    for (let i = slotIdx; i < this.length; i++) {
      slots[i].ch = ' ';
      slots[i].dp = false;
      slots[i].deg = false;
    }

    const glyphSets = this.mode === '7seg' ? SEG7_SETS : SEG14_SETS;

    for (let i = 0; i < this.length; i++) {
      const cell = this._cells[i];
      const slot = slots[i];

      if (slot.ch !== cell.lastCh) {
        cell.lastCh = slot.ch;
        const active = glyphSets[slot.ch] || EMPTY_SEG_SET;
        const segList = cell.segList;
        for (let j = 0; j < segList.length; j++) {
          const seg = segList[j];
          const shouldBeOn = active.has(seg.id);
          if (shouldBeOn !== seg.on) {
            seg.on = shouldBeOn;
            seg.el.classList.toggle('on', shouldBeOn);
          }
        }
      }

      if (slot.dp !== cell.lastDp) {
        cell.lastDp = slot.dp;
        cell.dp.classList.toggle('on', slot.dp);
      }

      if (cell.deg && slot.deg !== cell.lastDeg) {
        cell.lastDeg = slot.deg;
        cell.deg.classList.toggle('on', slot.deg);
      }
    }
  }
}
