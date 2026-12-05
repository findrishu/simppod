// React Bits Micro & Animation Primitives (JellyRadio, PeekRating, PulseHeart, StarBorder — adapted from DavidHDev/react-bits, MIT)
export function createStarBorderComponent(React) {
  const { useEffect, useRef } = React;



const THEMES = {
  dark: {
    surface: '#0c0c0f',
    text: '#fafafa',
    track: 'rgba(255, 255, 255, 0.1)',
    light: '#ffffff'
  },
  light: {
    surface: '#ffffff',
    text: '#18181b',
    track: 'rgba(24, 24, 27, 0.12)',
    light: '#18181b'
  }
};

const HOVERS = ['lap', 'brighten', 'reveal', 'none'];
const BLEED = 48;
const LAP = 0.9;
const TAU = Math.PI * 2;
const WHITE = [255, 255, 255];

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const wrap = (value, total) => ((value % total) + total) % total;
const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2);
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const rgba = (rgb, alpha) =>
  `rgba(${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])}, ${clamp(alpha, 0, 1).toFixed(3)})`;

let colorContext = null;

const toRgb = color => {
  colorContext = colorContext ?? document.createElement('canvas').getContext('2d');
  if (!colorContext) return WHITE;
  colorContext.fillStyle = '#000000';
  colorContext.fillStyle = color;
  const value = String(colorContext.fillStyle);
  if (value.startsWith('#')) {
    const hex = parseInt(value.slice(1, 7), 16);
    return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
  }
  const parts = value.match(/[\d.]+/g)?.map(Number) ?? WHITE;
  return [parts[0], parts[1], parts[2]];
};

const outline = (width, height, radius) => {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  const arc = (Math.PI * r) / 2;
  const across = Math.max(0, width - 2 * r);
  const down = Math.max(0, height - 2 * r);
  const segments = [
    { length: across, x: r, y: 0, dx: 1, dy: 0, angle: null },
    { length: arc, x: width - r, y: r, dx: 0, dy: 0, angle: -Math.PI / 2 },
    { length: down, x: width, y: r, dx: 0, dy: 1, angle: null },
    { length: arc, x: width - r, y: height - r, dx: 0, dy: 0, angle: 0 },
    { length: across, x: width - r, y: height, dx: -1, dy: 0, angle: null },
    { length: arc, x: r, y: height - r, dx: 0, dy: 0, angle: Math.PI / 2 },
    { length: down, x: 0, y: height - r, dx: 0, dy: -1, angle: null },
    { length: arc, x: r, y: r, dx: 0, dy: 0, angle: Math.PI }
  ];
  return {
    r,
    segments,
    total: Math.max(
      1,
      segments.reduce((sum, segment) => sum + segment.length, 0)
    )
  };
};

const pointAt = (shape, distance, point) => {
  let s = wrap(distance, shape.total);
  for (const segment of shape.segments) {
    if (segment.length > 0 && s <= segment.length) {
      if (segment.angle === null) {
        point.x = segment.x + segment.dx * s;
        point.y = segment.y + segment.dy * s;
        point.nx = segment.dy;
        point.ny = -segment.dx;
      } else {
        const angle = segment.angle + s / shape.r;
        point.nx = Math.cos(angle);
        point.ny = Math.sin(angle);
        point.x = segment.x + point.nx * shape.r;
        point.y = segment.y + point.ny * shape.r;
      }
      return point;
    }
    s -= segment.length;
  }
  return point;
};

const project = (shape, px, py) => {
  let best = Infinity;
  let found = 0;
  let offset = 0;
  shape.segments.forEach(segment => {
    if (segment.length > 0) {
      let s = 0;
      let x = 0;
      let y = 0;
      if (segment.angle === null) {
        s = clamp((px - segment.x) * segment.dx + (py - segment.y) * segment.dy, 0, segment.length);
        x = segment.x + segment.dx * s;
        y = segment.y + segment.dy * s;
      } else {
        let angle = wrap(Math.atan2(py - segment.y, px - segment.x) - segment.angle, TAU);
        if (angle > Math.PI / 2) angle = angle > Math.PI * 1.25 ? 0 : Math.PI / 2;
        s = angle * shape.r;
        x = segment.x + Math.cos(segment.angle + angle) * shape.r;
        y = segment.y + Math.sin(segment.angle + angle) * shape.r;
      }
      const distance = (px - x) ** 2 + (py - y) ** 2;
      if (distance < best) {
        best = distance;
        found = offset + s;
      }
    }
    offset += segment.length;
  });
  return found;
};

const StarBorder = ({
  as: Component = 'button',
  children,
  className = '',
  style,
  color,
  trailColor,
  duration = 4,
  thickness = 1,
  radius = 12,
  trailLength = 0.3,
  stars = 1,
  glow = 0.6,
  sparkle = false,
  direction = 'clockwise',
  hover = 'lap',
  clickPulse = true,
  theme = 'dark',
  backgroundColor,
  textColor,
  borderColor,
  ...rest
}) => {
  const rootRef = useRef(null);
  const canvasRef = useRef(null);
  const wakeRef = useRef(null);
  const palette = THEMES[theme] ?? THEMES.dark;
  const light = color ?? palette.light;
  const settings = {
    light: theme === 'light',
    color: light,
    trailColor: trailColor ?? light,
    duration: Math.max(0.3, duration),
    thickness: Math.max(0.5, thickness),
    radius: Math.max(0, radius),
    trailLength: clamp(trailLength, 0, 1),
    stars: clamp(Math.round(stars), 1, 6),
    glow: clamp(glow, 0, 1),
    sparkle,
    direction: direction === 'counterclockwise' ? -1 : 1,
    hover: HOVERS.includes(hover) ? hover : 'lap',
    clickPulse
  };
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!root || !canvas || !ctx) return undefined;

    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const point = { x: 0, y: 0, nx: 0, ny: -1 };
    const state = {
      width: 0,
      height: 0,
      dpr: 1,
      phase: 0,
      velocity: 0,
      motion: 0,
      lap: -1,
      time: 0,
      reveal: 0,
      boost: 0,
      flash: 0,
      emit: 0,
      hovered: false,
      focused: false,
      pointerX: 0,
      pointerY: 0,
      visible: true
    };
    const pulses = [];
    const dust = [];
    const colors = { key: '', head: WHITE, tail: WHITE };
    let raf = 0;
    let last = performance.now();
    let alive = true;

    let resizePending = false;
    const applyMeasure = () => {
      state.width = root.offsetWidth;
      state.height = root.offsetHeight;
      state.dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round((state.width + BLEED * 2) * state.dpr));
      canvas.height = Math.max(1, Math.round((state.height + BLEED * 2) * state.dpr));
    };

    const measure = () => {
      resizePending = true;
      wake();
    };

    const local = event => {
      const rect = root.getBoundingClientRect();
      const scaleX = rect.width ? state.width / rect.width : 1;
      const scaleY = rect.height ? state.height / rect.height : 1;
      return [(event.clientX - rect.left) * scaleX, (event.clientY - rect.top) * scaleY];
    };

    const shapeFor = s =>
      outline(
        Math.max(1, state.width - s.thickness),
        Math.max(1, state.height - s.thickness),
        s.radius - s.thickness / 2
      );

    const stroke = (x1, y1, x2, y2, width, style) => {
      ctx.lineWidth = width;
      ctx.strokeStyle = style;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    };

    const drawTrail = (s, shape, head, length, sign, intensity, tip = true) => {
      if (length < 0.5 || intensity <= 0) return;
      const steps = clamp(Math.ceil(length / 2), 2, 90);
      pointAt(shape, head, point);
      let px = point.x;
      let py = point.y;
      for (let i = 1; i <= steps; i++) {
        pointAt(shape, head - sign * length * (i / steps), point);
        const u = 1 - (i - 0.5) / steps;
        const fade = u * u * intensity;
        let tone = mix(colors.tail, colors.head, u);
        if (!s.light) tone = mix(tone, WHITE, u ** 6 * 0.65);
        ctx.lineCap = tip && i === 1 ? 'round' : 'butt';
        stroke(px, py, point.x, point.y, 2 + 6 * s.glow, rgba(tone, fade * (s.light ? 0.1 : 0.2) * s.glow));
        stroke(px, py, point.x, point.y, s.thickness, rgba(tone, fade));
        px = point.x;
        py = point.y;
      }
    };

    const drawHead = (s, x, y, intensity, twinkle) => {
      if (intensity <= 0) return;
      const tone = colors.head;
      const reach = (12 + 40 * s.glow) * (s.light ? 0.6 : 1);
      const bloom = ctx.createRadialGradient(x, y, 0, x, y, reach);
      const strength = (s.light ? 0.08 : 0.4) * s.glow * intensity;
      bloom.addColorStop(0, rgba(tone, strength));
      bloom.addColorStop(0.2, rgba(tone, strength * 0.4));
      bloom.addColorStop(0.5, rgba(tone, strength * 0.1));
      bloom.addColorStop(1, rgba(tone, 0));
      ctx.fillStyle = bloom;
      ctx.fillRect(x - reach, y - reach, reach * 2, reach * 2);
      if (!s.sparkle) return;

      const size = (1 + s.thickness * 0.6) * (s.light ? 0.85 : 1);
      const core = ctx.createRadialGradient(x, y, 0, x, y, size * 2.2);
      core.addColorStop(0, rgba(s.light ? tone : WHITE, intensity));
      core.addColorStop(s.light ? 0.3 : 0.4, rgba(s.light ? tone : mix(tone, WHITE, 0.5), intensity * 0.9));
      core.addColorStop(s.light ? 0.55 : 1, rgba(tone, s.light ? intensity * 0.12 : 0));
      core.addColorStop(1, rgba(tone, 0));
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(x, y, size * 2.2, 0, TAU);
      ctx.fill();

      const spike = (3 + 4 * s.glow + s.thickness * 1.5) * twinkle;
      const center = s.light ? tone : WHITE;
      const horizontal = ctx.createLinearGradient(x - spike, y, x + spike, y);
      horizontal.addColorStop(0, rgba(tone, 0));
      horizontal.addColorStop(0.5, rgba(center, intensity * 0.95));
      horizontal.addColorStop(1, rgba(tone, 0));
      stroke(x - spike, y, x + spike, y, s.light ? 0.75 : 1, horizontal);
      const vertical = ctx.createLinearGradient(x, y - spike, x, y + spike);
      vertical.addColorStop(0, rgba(tone, 0));
      vertical.addColorStop(0.5, rgba(center, intensity * 0.95));
      vertical.addColorStop(1, rgba(tone, 0));
      stroke(x, y - spike, x, y + spike, s.light ? 0.75 : 1, vertical);
    };

    const spawnDust = (x, y, nx, ny, speed) => {
      if (dust.length > 48) return;
      const push = 3 + Math.random() * 10;
      const drift = (Math.random() - 0.5) * 8;
      dust.push({
        x: x + nx * (Math.random() * 3 - 1),
        y: y + ny * (Math.random() * 3 - 1),
        vx: nx * push - ny * drift - speed * -ny * 0.04,
        vy: ny * push + nx * drift - speed * nx * 0.04,
        age: 0,
        life: 0.35 + Math.random() * 0.5,
        size: 0.45 + Math.random() * 0.7,
        seed: Math.random() * TAU
      });
    };

    const draw = (base, shape) => {
      const s = state.boost > 0.001 ? { ...base, glow: Math.min(1.5, base.glow + 0.4 * state.boost) } : base;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (state.width < 2 || state.height < 2) return;
      const offset = (BLEED + s.thickness / 2) * state.dpr;
      ctx.setTransform(state.dpr, 0, 0, state.dpr, offset, offset);
      ctx.globalCompositeOperation = s.light ? 'source-over' : 'lighter';
      ctx.lineCap = 'butt';

      const total = shape.total;
      const spacing = total / s.stars;
      const speed = Math.abs(state.motion);
      const sign = state.motion >= 0 ? 1 : -1;
      const span = s.trailLength * s.duration;
      const length = Math.min(speed * span, spacing * 0.92, total * 0.6);
      const intensity = state.reveal * (1 + 0.4 * state.boost + 0.6 * state.flash);

      const ring = state.flash * (s.light ? 0.18 : 0.32) + state.boost * state.reveal * (s.light ? 0.07 : 0.12);
      if (ring > 0.005) {
        ctx.lineWidth = s.thickness + 2 * s.glow;
        ctx.strokeStyle = rgba(colors.head, ring);
        ctx.beginPath();
        ctx.roundRect(
          0,
          0,
          Math.max(1, state.width - s.thickness),
          Math.max(1, state.height - s.thickness),
          Math.max(0, shape.r)
        );
        ctx.stroke();
      }

      const still = clamp(1 - speed / Math.max(1, (total / s.duration) * 0.6), 0, 1) * Math.min(1, intensity);
      const rest = (10 + 14 * s.glow + s.thickness * 2) * still;
      for (let i = 0; i < s.stars; i++) {
        const head = state.phase + i * spacing;
        drawTrail(s, shape, head, length, sign, Math.min(1, intensity));
        if (still > 0.01) {
          drawTrail(s, shape, head, rest, 1, still, false);
          drawTrail(s, shape, head, rest, -1, still, false);
        }
      }

      pulses.forEach(pulse => {
        const progress = pulse.age / 0.65;
        const fade = (1 - progress) ** 2;
        const travel = (total / 2) * (1 - (1 - Math.min(1, pulse.age / 0.5)) ** 2);
        const tail = Math.min(travel, total * 0.16);
        [1, -1].forEach(way => {
          const front = pulse.origin + way * travel;
          drawTrail(s, shape, front, tail, way, fade);
          pointAt(shape, front, point);
          drawHead(s, point.x, point.y, fade * 0.8, 0.8);
        });
      });

      for (let i = 0; i < s.stars; i++) {
        pointAt(shape, state.phase + i * spacing, point);
        const twinkle = 0.82 + 0.18 * Math.sin(state.time * 6.1 + i * 2.3) * Math.sin(state.time * 2.7 + i);
        drawHead(s, point.x, point.y, Math.min(1.3, intensity), twinkle);
      }

      dust.forEach(mote => {
        const left = 1 - mote.age / mote.life;
        const shimmer = 0.45 + 0.55 * Math.sin(state.time * 20 + mote.seed);
        const alpha = left * shimmer * state.reveal * (s.light ? 0.35 : 0.9);
        if (alpha <= 0.01) return;
        ctx.fillStyle = rgba(s.light ? colors.head : mix(colors.tail, WHITE, 0.6), alpha);
        ctx.beginPath();
        ctx.arc(mote.x, mote.y, mote.size * (0.6 + 0.4 * left), 0, TAU);
        ctx.fill();
      });
    };

    const frame = now => {
      raf = 0;
      if (resizePending) {
        resizePending = false;
        applyMeasure();
      }
      if (!alive) return;
      const s = settingsRef.current;
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      state.time += dt;

      const key = `${s.color}|${s.trailColor}`;
      if (key !== colors.key) {
        colors.key = key;
        colors.head = toRgb(s.color);
        colors.tail = toRgb(s.trailColor);
      }

      const shape = shapeFor(s);
      const total = shape.total;
      const spacing = total / s.stars;
      const engaged = state.hovered || state.focused;
      const cruise = reduce ? 0 : (s.direction * total) / s.duration;

      const revealTarget = s.hover === 'reveal' && !engaged ? 0 : 1;
      state.reveal += (revealTarget - state.reveal) * (1 - Math.exp(-dt / (revealTarget > state.reveal ? 0.16 : 0.45)));
      const boostTarget = s.hover === 'brighten' && engaged ? 1 : 0;
      state.boost += (boostTarget - state.boost) * (1 - Math.exp(-dt / (boostTarget > state.boost ? 0.18 : 0.5)));
      state.flash *= Math.exp(-dt / 0.22);

      state.velocity += (cruise - state.velocity) * (1 - Math.exp(-dt / 0.45));
      let extra = 0;
      if (state.lap >= 0) {
        const before = ease(Math.min(1, state.lap / LAP));
        state.lap += dt;
        extra = (ease(Math.min(1, state.lap / LAP)) - before) * total * s.direction;
        if (state.lap >= LAP) state.lap = -1;
      }
      state.motion = state.velocity + extra / dt;
      state.phase = wrap(state.phase + state.velocity * dt + extra, total);

      const pace = Math.abs(state.motion) / Math.max(1, Math.abs(total / s.duration));
      if (s.sparkle && !reduce && state.reveal > 0.05) {
        state.emit += dt * (2 + 6 * Math.min(2, pace)) * s.stars;
        while (state.emit > 1) {
          state.emit -= 1;
          pointAt(shape, state.phase + Math.floor(Math.random() * s.stars) * spacing, point);
          spawnDust(point.x, point.y, point.nx, point.ny, state.motion);
        }
      }
      for (let i = dust.length - 1; i >= 0; i--) {
        const mote = dust[i];
        mote.age += dt;
        mote.x += mote.vx * dt;
        mote.y += mote.vy * dt;
        mote.vx *= Math.exp(-dt * 2.2);
        mote.vy *= Math.exp(-dt * 2.2);
        if (mote.age >= mote.life) dust.splice(i, 1);
      }
      for (let i = pulses.length - 1; i >= 0; i--) {
        pulses[i].age += dt;
        if (pulses[i].age >= 0.65) pulses.splice(i, 1);
      }

      draw(s, shape);

      const settling =
        Math.abs(revealTarget - state.reveal) > 0.002 ||
        Math.abs(boostTarget - state.boost) > 0.002 ||
        state.flash > 0.01 ||
        pulses.length > 0 ||
        dust.length > 0;
      const moving = Math.abs(state.motion) > 0.05 || cruise !== 0 || state.lap >= 0;
      const showing = state.reveal > 0.002 || revealTarget > 0;
      if (state.visible && (settling || (moving && showing) || state.hovered)) raf = requestAnimationFrame(frame);
    };

    const wake = () => {
      if (raf || !alive || !state.visible) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    wakeRef.current = wake;

    const onEnter = event => {
      const s = settingsRef.current;
      [state.pointerX, state.pointerY] = local(event);
      state.hovered = true;
      if (s.hover === 'reveal' && state.reveal < 0.15) {
        state.phase = project(shapeFor(s), state.pointerX - s.thickness / 2, state.pointerY - s.thickness / 2);
        state.velocity = 0;
      }
      if (s.hover === 'lap' && state.lap < 0 && !reduce) state.lap = 0;
      wake();
    };
    const onLeave = () => {
      state.hovered = false;
      wake();
    };
    const pulse = origin => {
      if (!settingsRef.current.clickPulse) return;
      pulses.push({ origin, age: 0 });
      if (pulses.length > 4) pulses.shift();
      state.flash = 1;
      wake();
    };
    const onDown = event => {
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      const s = settingsRef.current;
      const [x, y] = local(event);
      pulse(project(shapeFor(s), x - s.thickness / 2, y - s.thickness / 2));
    };
    const onClick = event => {
      if (event.detail === 0) pulse(state.phase);
    };
    const onFocus = () => {
      state.focused = root.matches(':focus-visible');
      if (state.focused && settingsRef.current.hover === 'lap' && state.lap < 0 && !reduce) state.lap = 0;
      wake();
    };
    const onBlur = () => {
      state.focused = false;
      wake();
    };

    const resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(root);
    const visibility = new IntersectionObserver(entries => {
      state.visible = entries.some(entry => entry.isIntersecting);
      if (state.visible) wake();
    });
    visibility.observe(root);
    root.addEventListener('pointerenter', onEnter);
    root.addEventListener('pointerleave', onLeave);
    root.addEventListener('pointerdown', onDown);
    root.addEventListener('click', onClick);
    root.addEventListener('focus', onFocus);
    root.addEventListener('blur', onBlur);
    measure();

    return () => {
      alive = false;
      wakeRef.current = null;
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      visibility.disconnect();
      root.removeEventListener('pointerenter', onEnter);
      root.removeEventListener('pointerleave', onLeave);
      root.removeEventListener('pointerdown', onDown);
      root.removeEventListener('click', onClick);
      root.removeEventListener('focus', onFocus);
      root.removeEventListener('blur', onBlur);
    };
  }, []);

  useEffect(() => {
    wakeRef.current?.();
  });

  return React.createElement(
    Component,
    {
      ref: rootRef,
      className: `star-border${className ? ` ${className}` : ''}`,
      style: {
        '--star-border-radius': `${settings.radius}px`,
        '--star-border-thickness': `${settings.thickness}px`,
        '--star-border-surface': backgroundColor ?? palette.surface,
        '--star-border-text': textColor ?? palette.text,
        '--star-border-track': borderColor ?? palette.track,
        ...style
      },
      ...(Component === 'button' && rest.type === undefined ? { type: 'button' } : null),
      ...rest
    },
    React.createElement('canvas', { ref: canvasRef, className: 'star-border__light', 'aria-hidden': 'true' }),
    children
  );
};

  return StarBorder;
}

export function createPeekRatingComponent(React) {
  const { useEffect, useLayoutEffect, useRef, useState } = React;



const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const reducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function PeekRating({
  value: valueProp,
  defaultValue = 0,
  onChange,
  onPreview,
  count = 5,
  shape = 'star',
  icon,
  labels = [],
  activeColor = '#f5b400',
  idleColor = '#52525b',
  tipColor = '#27272a',
  tipTextColor = '#f5f5f5',
  size = 28,
  lift = 6,
  magnify = 1.15,
  riseDuration = 320,
  popScale = 1.3,
  showTip = true,
  allowClear = true,
  readOnly = false,
  disabled = false,
  ariaLabel = 'Rating',
  className = ''
}) {
  const [inner, setInner] = useState(defaultValue);
  const value = clamp(valueProp ?? inner, 0, count);
  const interactive = !readOnly && !disabled;

  const rootRef = useRef(null);
  const rowRef = useRef(null);
  const tipEl = useRef(null);
  const starEls = useRef([]);
  const liftEls = useRef([]);
  const glyphEls = useRef([]);
  const st = useRef({ hover: null, pressing: false, pointerId: null, settled: false, rect: null, rtl: false });

  const paint = () => {
    const { hover, settled, rtl } = st.current;
    const previewing = hover !== null && !settled;
    const shown = previewing ? hover + 1 : value;
    const still = reducedMotion();

    for (let i = 0; i < count; i++) {
      const liftEl = liftEls.current[i];
      const glyphEl = glyphEls.current[i];
      if (!liftEl || !glyphEl) continue;
      const lifted = previewing && !still && i <= hover;
      liftEl.style.transform = lifted
        ? `translateY(${-lift}px) scale(${i === hover ? magnify : 1})`
        : 'translateY(0px) scale(1)';
      glyphEl.dataset.lit = i < shown;
    }

    const tip = tipEl.current;
    if (!tip) return;
    if (previewing && showTip) {
      const row = rowRef.current;
      const slot = row ? row.clientWidth / count : size;
      const visual = rtl ? count - 1 - hover : hover;
      const wasHidden = tip.dataset.show !== 'true';
      if (wasHidden) tip.style.transition = 'none';
      tip.textContent = labels[hover] ?? String(hover + 1);
      tip.style.transform = `translate(calc(${slot * (visual + 0.5)}px - 50%), 0)`;
      if (wasHidden) {
        void tip.offsetWidth;
        tip.style.transition = '';
      }
      tip.dataset.show = 'true';
    } else {
      tip.dataset.show = 'false';
    }
  };
  useLayoutEffect(paint);

  const setHover = index => {
    if (index === st.current.hover) return;
    st.current.hover = index;
    if (index !== null) st.current.settled = false;
    paint();
    onPreview?.(index === null ? null : index + 1);
  };
  const setHoverRef = useRef(setHover);
  setHoverRef.current = setHover;

  const measure = () => {
    const row = rowRef.current;
    if (!row) return;
    st.current.rect = row.getBoundingClientRect();
    st.current.rtl = getComputedStyle(row).direction === 'rtl';
  };

  const indexAt = (x, y) => {
    const { rect, pressing, rtl } = st.current;
    if (!rect || !rect.width) return null;
    if (pressing && (y < rect.top - size || y > rect.bottom + size)) return null;
    const index = clamp(Math.floor(((x - rect.left) / rect.width) * count), 0, count - 1);
    return rtl ? count - 1 - index : index;
  };

  const commit = (next, pop = true) => {
    if (valueProp === undefined) setInner(next);
    onChange?.(next);
    st.current.settled = true;
    paint();
    const glyph = glyphEls.current[next - 1];
    if (pop && next > 0 && popScale > 1 && glyph && typeof glyph.animate === 'function' && !reducedMotion()) {
      glyph.getAnimations().forEach(animation => animation.cancel());
      glyph.animate(
        [
          { transform: 'scale(1)', easing: EASE_OUT },
          { transform: `scale(${popScale})`, offset: 0.35, easing: EASE_OUT },
          { transform: 'scale(1)' }
        ],
        { duration: 300 }
      );
    }
  };

  const handlePointerEnter = e => {
    if (!interactive || e.pointerType !== 'mouse') return;
    rootRef.current?.removeAttribute('data-instant');
    measure();
  };

  const handlePointerDown = e => {
    if (!interactive || e.button !== 0 || st.current.pointerId !== null) return;
    rootRef.current?.removeAttribute('data-instant');
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    st.current.pointerId = e.pointerId;
    st.current.pressing = true;
    measure();
    setHover(indexAt(e.clientX, e.clientY));
  };

  const handlePointerMove = e => {
    if (!interactive) return;
    const { pressing, pointerId } = st.current;
    if (e.pointerType !== 'mouse' && !pressing) return;
    if (pressing && e.pointerId !== pointerId) return;
    if (!pressing && !st.current.rect) measure();
    setHover(indexAt(e.clientX, e.clientY));
  };

  const endPress = e => {
    const { pressing, pointerId, hover } = st.current;
    if (!pressing || e.pointerId !== pointerId) return;
    st.current.pressing = false;
    st.current.pointerId = null;
    if (e.type === 'pointerup' && hover !== null) {
      const next = hover + 1;
      commit(allowClear && next === value ? 0 : next);
    }
    if (e.pointerType !== 'mouse') setHover(null);
  };

  const handlePointerLeave = () => {
    if (!st.current.pressing) setHover(null);
  };

  const handleKeyDown = e => {
    if (!interactive) return;
    const min = allowClear ? 0 : 1;
    let next;
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        next = clamp(value + 1, min, count);
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        next = clamp(value - 1, min, count);
        break;
      case 'Home':
        next = 1;
        break;
      case 'End':
        next = count;
        break;
      case 'Backspace':
      case 'Delete':
        if (!allowClear) return;
        next = 0;
        break;
      case ' ':
      case 'Enter': {
        const index = starEls.current.indexOf(e.target);
        if (index === -1) return;
        next = allowClear && index + 1 === value ? 0 : index + 1;
        break;
      }
      default:
        return;
    }
    e.preventDefault();
    rootRef.current?.setAttribute('data-instant', 'true');
    st.current.hover = null;
    commit(next, false);
    starEls.current[Math.max(next, 1) - 1]?.focus();
  };

  useEffect(() => {
    const reset = () => {
      st.current.pressing = false;
      st.current.pointerId = null;
      setHoverRef.current(null);
    };
    const onVisibility = () => {
      if (document.hidden) reset();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', reset);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', reset);
    };
  }, []);

  const Star = readOnly ? 'span' : 'button';
  const tipRoom = interactive && showTip ? Math.round(size * 0.9) : 0;

  const starSvg = React.createElement(
    'svg',
    { viewBox: '0 0 24 24', fill: 'currentColor', stroke: 'currentColor', strokeWidth: '1.5', strokeLinejoin: 'round' },
    React.createElement('path', { d: 'M12 2.5l2.9 5.88 6.5.94-4.7 4.58 1.11 6.48L12 17.32l-5.81 3.06 1.11-6.48-4.7-4.58 6.5-.94z' })
  );
  return React.createElement(
    'div',
    {
      ref: rootRef,
      role: readOnly ? 'img' : 'radiogroup',
      'aria-label': readOnly ? `${value} of ${count}` : ariaLabel,
      'aria-disabled': disabled || undefined,
      className: `peek-rating${className ? ` ${className}` : ''}`,
      style: {
        '--pr-active': activeColor,
        '--pr-idle': idleColor,
        '--pr-tip': tipColor,
        '--pr-tip-text': tipTextColor,
        '--pr-size': `${size}px`,
        '--pr-gap': `${Math.round(size * 0.22)}px`,
        '--pr-room': `${lift + tipRoom}px`,
        '--pr-rise': `${riseDuration}ms`
      },
      onKeyDown: readOnly ? undefined : handleKeyDown
    },
    React.createElement(
      'div',
      {
        ref: rowRef,
        className: 'peek-rating__row',
        onPointerEnter: handlePointerEnter,
        onPointerDown: handlePointerDown,
        onPointerMove: handlePointerMove,
        onPointerUp: endPress,
        onPointerCancel: endPress,
        onLostPointerCapture: endPress,
        onPointerLeave: handlePointerLeave
      },
      interactive && showTip ? React.createElement('span', { ref: tipEl, className: 'peek-rating__tip', 'aria-hidden': 'true' }) : null,
      Array.from({ length: count }, (_, i) => {
        const checked = value === i + 1;
        const label = labels[i] ? `${i + 1} of ${count}, ${labels[i]}` : `${i + 1} of ${count}`;
        return React.createElement(
          Star,
          {
            key: i,
            ref: el => { starEls.current[i] = el; },
            type: readOnly ? undefined : 'button',
            className: 'peek-rating__star',
            role: readOnly ? undefined : 'radio',
            'aria-checked': readOnly ? undefined : checked,
            'aria-label': readOnly ? undefined : label,
            'aria-hidden': readOnly || undefined,
            tabIndex: !interactive ? -1 : (value === 0 ? i === 0 : checked) ? 0 : -1
          },
          React.createElement(
            'span',
            { ref: el => { liftEls.current[i] = el; }, className: 'peek-rating__lift' },
            React.createElement(
              'span',
              { ref: el => { glyphEls.current[i] = el; }, className: 'peek-rating__glyph' },
              icon ?? starSvg
            )
          )
        );
      })
    )
  );
}
  return PeekRating;
}

export function createPulseHeartComponent(React) {
  const { useEffect, useLayoutEffect, useRef, useState } = React;



const OUT = 0.4;

const back = (k, c) => {
  const u = k - 1;
  return 1 + (c + 1) * u ** 3 + c * u ** 2;
};
const swellOf = (t, c) => (t <= 0 ? 0 : t < OUT ? 1 - (1 - t / OUT) ** 3 : 1 - back((t - OUT) / (1 - OUT), c));
const format = n => new Intl.NumberFormat().format(n);
const reducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function PulseHeart({
  liked: likedProp,
  defaultLiked = false,
  count = 0,
  onChange,
  showCount = true,
  icon = 'heart',
  idleOutline = true,
  size = 40,
  corner = 32,
  likedColor = '#ff4d6d',
  idleColor = '#8b8b93',
  pillColor = '#232326',
  textColor = '#f5f5f5',
  duration = 560,
  dotSize = 0.3,
  overshoot = 1.7,
  beat = 3,
  rollDuration = 350,
  disabled = false,
  label = 'Like',
  className = ''
}) {
  const controlled = likedProp !== undefined;
  const [inner, setInner] = useState(defaultLiked);
  const [total, setTotal] = useState(count);
  const liked = controlled ? likedProp : inner;
  const [shown, setShown] = useState({ liked, count });
  const [roll, setRoll] = useState(null);

  const rootRef = useRef(null);
  const pillRef = useRef(null);
  const heartRef = useRef(null);
  const glyphRef = useRef(null);
  const rollRef = useRef(null);
  const raf = useRef(0);
  const rollTimer = useRef(0);
  const viaPointer = useRef(false);
  const shownRef = useRef(shown);
  const logical = useRef({ liked, count: total });
  logical.current = { liked, count: total };
  const cfg = useRef({ duration, dotSize, overshoot, beat, rollDuration });
  cfg.current = { duration, dotSize, overshoot, beat, rollDuration };

  useEffect(() => {
    setTotal(count);
  }, [count]);

  useEffect(() => {
    if (raf.current) return;
    if (shownRef.current.liked === liked && shownRef.current.count === total) return;
    shownRef.current = { liked, count: total };
    setShown(shownRef.current);
  }, [liked, total]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || root.dataset.instant === undefined) return;
    root.getBoundingClientRect();
    delete root.dataset.instant;
  }, [shown]);

  useLayoutEffect(() => {
    const el = rollRef.current;
    if (!el || !roll) return;
    el.style.transition = 'none';
    el.style.transform = `translateY(${roll.up ? '0' : '-1em'})`;
    el.getBoundingClientRect();
    el.style.transition = '';
    el.style.transform = `translateY(${roll.up ? '-1em' : '0'})`;
  }, [roll]);

  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      clearTimeout(rollTimer.current);
    },
    []
  );

  const startRoll = (from, to) => {
    if (from === to) return;
    const a = format(from);
    const b = format(to);
    const changed = a.length === b.length ? [...b].flatMap((ch, i) => (ch !== a[i] ? [i] : [])) : [];
    setRoll({ a, b, at: changed.length === 1 ? changed[0] : -1, up: to > from });
    clearTimeout(rollTimer.current);
    rollTimer.current = setTimeout(() => setRoll(null), cfg.current.rollDuration);
  };

  const run = (nextLiked, nextCount) => {
    const root = rootRef.current;
    const heart = heartRef.current;
    const pill = pillRef.current;
    if (!root || !heart || !pill) return;
    const glyph = glyphRef.current;
    root.dataset.running = '';
    let swapped = false;
    let prev = 0;
    const t0 = performance.now();
    const tick = now => {
      const { duration: D, dotSize: dot, overshoot: c, beat: B } = cfg.current;
      const t = Math.min(1, (now - t0) / D);
      const step = prev ? now - prev : 1000 / 60;
      prev = now;
      const s = swellOf(t, c);
      const k = 1 - (1 - dot) * s;
      if (glyph) glyph.setAttribute('transform', `translate(12 12) scale(${k}) translate(-12 -12)`);
      else heart.style.transform = `scale(${k})`;
      pill.style.transform = `scale(${1 - (B / 100) * s})`;
      if (!swapped && t + step / 2 / D >= OUT) {
        swapped = true;
        root.dataset.liked = String(nextLiked);
        startRoll(shownRef.current.count, nextCount);
        shownRef.current = { liked: nextLiked, count: nextCount };
        setShown(shownRef.current);
      }
      if (t < 1) {
        raf.current = requestAnimationFrame(tick);
        return;
      }
      raf.current = 0;
      if (glyph) glyph.removeAttribute('transform');
      heart.style.transform = '';
      pill.style.transform = '';
      delete root.dataset.running;
      const l = logical.current;
      if (l.liked !== shownRef.current.liked || l.count !== shownRef.current.count) {
        shownRef.current = { liked: l.liked, count: l.count };
        setShown(shownRef.current);
      }
    };
    raf.current = requestAnimationFrame(tick);
  };

  const handlePointerDown = e => {
    if (e.button !== 0 || disabled) return;
    viaPointer.current = true;
    if (!reducedMotion() && rootRef.current) rootRef.current.dataset.pressed = '';
  };
  const handlePointerUp = () => {
    if (rootRef.current) delete rootRef.current.dataset.pressed;
  };
  const handlePointerCancel = () => {
    viaPointer.current = false;
    handlePointerUp();
  };
  const handleKeyDown = () => {
    viaPointer.current = false;
  };
  const handleClick = e => {
    if (disabled || raf.current) return;
    const pointer = viaPointer.current && e.detail !== 0;
    viaPointer.current = false;
    const nextLiked = !liked;
    const nextCount = total + (nextLiked ? 1 : -1);
    if (!controlled) setInner(nextLiked);
    setTotal(nextCount);
    onChange?.(nextLiked, nextCount);
    if (pointer && !reducedMotion()) run(nextLiked, nextCount);
    else if (rootRef.current) rootRef.current.dataset.instant = '';
  };

  const text = format(shown.count);
  const cells = roll
    ? roll.at === -1
      ? [{ top: roll.up ? roll.a : roll.b, bottom: roll.up ? roll.b : roll.a }]
      : [...roll.b].map((ch, i) =>
          i === roll.at ? { top: roll.up ? roll.a[i] : ch, bottom: roll.up ? ch : roll.a[i] } : { ch }
        )
    : [...text].map(ch => ({ ch }));

  return React.createElement(
    'button',
    {
      ref: rootRef,
      type: 'button',
      title: label,
      'aria-pressed': liked,
      disabled,
      'data-liked': String(shown.liked),
      'data-solid': idleOutline ? undefined : '',
      'data-no-count': showCount ? undefined : '',
      className: `pulse-heart${className ? ` ${className}` : ''}`,
      style: {
        '--ph-size': `${size}px`,
        '--ph-corner': `${corner}px`,
        '--ph-pill': pillColor,
        '--ph-idle': idleColor,
        '--ph-liked': likedColor,
        '--ph-text': textColor,
        '--ph-roll': `${rollDuration}ms`,
        '--ph-stroke': `${(1.8 * size) / 24}px`
      },
      onPointerDown: handlePointerDown,
      onPointerUp: handlePointerUp,
      onPointerLeave: handlePointerUp,
      onPointerCancel: handlePointerCancel,
      onKeyDown: handleKeyDown,
      onClick: handleClick
    },
    React.createElement(
      'span',
      { ref: pillRef, className: 'pulse-heart__pill' },
      React.createElement(
        'span',
        { ref: heartRef, className: 'pulse-heart__heart', 'aria-hidden': 'true' },
        typeof icon === 'string'
          ? React.createElement(
              'svg',
              { viewBox: '0 0 24 24', xmlns: 'http://www.w3.org/2000/svg' },
              React.createElement(
                'g',
                { ref: glyphRef },
                React.createElement('path', {
                  d: 'M12 20.8l-1.45-1.32C5.4 14.8 2 11.72 2 7.95 2 4.86 4.42 2.5 7.5 2.5c1.74 0 3.41.81 4.5 2.09C13.09 3.31 14.76 2.5 16.5 2.5 19.58 2.5 22 4.86 22 7.95c0 3.77-3.4 6.85-8.55 11.54L12 20.8z',
                  vectorEffect: 'non-scaling-stroke'
                })
              )
            )
          : icon
      ),
      showCount
        ? React.createElement(
            'span',
            { className: 'pulse-heart__count', 'aria-hidden': 'true' },
            cells.map((cell, i) =>
              'ch' in cell
                ? React.createElement('span', { key: `c${i}` }, cell.ch)
                : React.createElement(
                    'span',
                    { key: `r${i}`, className: 'pulse-heart__slot' },
                    React.createElement(
                      'span',
                      { ref: rollRef, className: 'pulse-heart__roll' },
                      React.createElement('span', null, cell.top),
                      React.createElement('span', null, cell.bottom)
                    )
                  )
            )
          )
        : null,
      React.createElement('span', { className: 'pulse-heart__sr' }, showCount ? `${label}, ${format(total)}` : label)
    )
  );
}
  return PulseHeart;
}


export function createJellyRadioComponent(React) {
  const { useEffect, useLayoutEffect, useRef, useState } = React;
  const DEFAULT_ITEMS = ['Off', 'Low', 'Medium', 'High', 'Max'];
  const SIZES = { sm: [26, 11.5, 11], md: [32, 12.5, 14], lg: [40, 13.5, 18] };

  return function JellyRadio({
    items = DEFAULT_ITEMS,
    value,
    defaultValue,
    onChange,
    chipColor = 'var(--surface)',
    activeColor = 'var(--accent)',
    textColor = 'var(--text-secondary)',
    activeTextColor = '#ffffff',
    size = 'sm',
    gap = 7,
    radius = 18,
    swell = 0.16,
    barge = 5,
    shrink = 0.04,
    jelly = 1,
    bounce = 0.25,
    stagger = 20,
    stiffness = 560,
    disabled = false,
    ariaLabel = 'Options',
    className = ''
  }) {
    const list = items.map(it => (typeof it === 'string' ? { value: it, label: it } : it));
    const [inner, setInner] = useState(() => defaultValue ?? list[0]?.value);
    const current = value ?? inner;
    const at = Math.max(0, list.findIndex(it => it.value === current));
    const groupRef = useRef(null);
    const chipRefs = useRef([]);
    const widths = useRef([]);
    const anims = useRef([]);
    const rafRef = useRef(0);
    const lastRef = useRef(0);
    const applied = useRef(at);
    const cfg = useRef({});
    cfg.current = { swell, barge, shrink, jelly, bounce, stagger, stiffness, count: list.length };
    const [h, font, px] = SIZES[size] ?? SIZES.md;
    const itemsKey = list.map(it => it.value).join('|');

    const ensureAnim = i => {
      if (!anims.current[i]) {
        const makeAxis = val => ({ val, target: val, vel: 0, k: stiffness, m: 0.9, d: 2 * Math.sqrt(stiffness * 0.9) * (1 - bounce), delayLeft: 0 });
        anims.current[i] = { x: makeAxis(0), sx: makeAxis(1), sy: makeAxis(1) };
      }
      return anims.current[i];
    };

    const startLoop = () => {
      if (rafRef.current) return;
      lastRef.current = performance.now();
      const tick = now => {
        rafRef.current = 0;
        const dt = Math.min(1 / 30, Math.max(0.001, (now - lastRef.current) / 1000));
        lastRef.current = now;
        const steps = Math.max(1, Math.ceil(dt * 240));
        const hStep = dt / steps;
        let moving = false;

        for (let i = 0; i < cfg.current.count; i++) {
          const a = anims.current[i];
          const el = chipRefs.current[i];
          if (!a || !el) continue;
          for (const axis of [a.x, a.sx, a.sy]) {
            if (axis.delayLeft > 0) {
              axis.delayLeft = Math.max(0, axis.delayLeft - dt);
              moving = true;
              continue;
            }
            for (let s = 0; s < steps; s++) {
              axis.vel = (axis.vel + hStep * (axis.k / axis.m) * (axis.target - axis.val)) / (1 + hStep * (axis.d / axis.m) + hStep * hStep * (axis.k / axis.m));
              axis.val += axis.vel * hStep;
            }
            if (Math.abs(axis.vel) > 0.002 || Math.abs(axis.target - axis.val) > 0.002) {
              moving = true;
            } else {
              axis.val = axis.target;
              axis.vel = 0;
            }
          }
          el.style.transform = `translateX(${a.x.val.toFixed(2)}px) scale(${a.sx.val.toFixed(4)}, ${a.sy.val.toFixed(4)})`;
        }
        if (moving) rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    };

    const apply = (sel, instant) => {
      const C = cfg.current;
      const group = groupRef.current;
      const rtl = group ? getComputedStyle(group).direction === 'rtl' : false;
      const push = ((widths.current[sel] ?? 0) * C.swell) / 2 + C.barge;
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      for (let i = 0; i < C.count; i++) {
        const a = ensureAnim(i);
        const el = chipRefs.current[i];
        const on = i === sel;
        const far = Math.abs(i - sel);
        const dir = Math.sign(i - sel) * (rtl ? -1 : 1);
        const x = dir * push;
        const s = on ? 1 + C.swell : 1 - C.shrink;
        if (instant || reduce) {
          a.x.val = a.x.target = x; a.x.vel = 0; a.x.delayLeft = 0;
          a.sx.val = a.sx.target = s; a.sx.vel = 0; a.sx.delayLeft = 0;
          a.sy.val = a.sy.target = s; a.sy.vel = 0; a.sy.delayLeft = 0;
          if (el) el.style.transform = `translateX(${x.toFixed(2)}px) scale(${s}, ${s})`;
          continue;
        }
        const k = C.stiffness * (1 - 0.12 * Math.min(far, 3));
        const j = C.jelly;
        const delay = (far * C.stagger) / 1000;
        const setAxis = (axis, target, stiff, mass, bnc, del) => {
          axis.target = target;
          axis.k = stiff;
          axis.m = Math.max(0.2, mass);
          axis.d = 2 * Math.sqrt(axis.k * axis.m) * Math.max(0.05, 1 - bnc);
          axis.delayLeft = del;
        };
        setAxis(a.x, x, k, 0.9, C.bounce, delay);
        setAxis(a.sx, s, k * (1 + 0.24 * j), 0.9 - 0.1 * j, Math.min(0.85, C.bounce + 0.3 * j), delay);
        setAxis(a.sy, s, k * (1 - 0.14 * j), 0.9 + 0.05 * j, C.bounce, delay + 0.05 * j);
      }
      if (!instant) startLoop();
    };

    const measure = () => {
      const group = groupRef.current;
      if (!group) return;
      widths.current = chipRefs.current.map(el => el?.offsetWidth ?? 0);
      const chipH = chipRefs.current[0]?.offsetHeight ?? 0;
      const maxW = Math.max(0, ...widths.current);
      group.style.setProperty('--jr-pad-x', `${Math.ceil((maxW * swell * 1.3) / 2 + barge) + 2}px`);
      group.style.setProperty('--jr-pad-y', `${Math.ceil((chipH * swell) / 2) + 2}px`);
    };

    useLayoutEffect(() => {
      const settle = () => {
        measure();
        apply(applied.current, true);
      };
      settle();
      const observer = new ResizeObserver(settle);
      if (groupRef.current) observer.observe(groupRef.current);
      return () => observer.disconnect();
    }, [itemsKey, size, gap, swell, barge, shrink]);

    useEffect(() => {
      if (applied.current === at) return;
      applied.current = at;
      apply(at, false);
    }, [at]);

    useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

    const commit = (i, instant) => {
      if (disabled || !list[i] || list[i].disabled) return;
      if (i === at) return;
      applied.current = i;
      apply(i, instant);
      if (value === undefined) setInner(list[i].value);
      onChange?.(list[i].value, i);
    };

    const stepFrom = (i, dir) => {
      const n = list.length;
      let j = i;
      for (let tries = 0; tries < n; tries++) {
        j = (j + dir + n) % n;
        if (!list[j].disabled) return j;
      }
      return i;
    };

    const onKeyDown = (e, i) => {
      let next = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = stepFrom(i, 1);
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = stepFrom(i, -1);
      else if (e.key === 'Home') next = stepFrom(-1, 1);
      else if (e.key === 'End') next = stepFrom(list.length, -1);
      else if (e.key === ' ' || e.key === 'Enter') next = i;
      if (next === null) return;
      e.preventDefault();
      commit(next, true);
      chipRefs.current[next]?.focus();
    };

    return React.createElement(
      'div',
      {
        ref: groupRef,
        role: 'radiogroup',
        'aria-label': ariaLabel,
        'data-disabled': disabled ? '' : undefined,
        className: `jelly-radio${className ? ` ${className}` : ''}`,
        style: {
          '--jr-chip': chipColor,
          '--jr-active': activeColor,
          '--jr-text': textColor,
          '--jr-active-text': activeTextColor,
          '--jr-gap': `${gap}px`,
          '--jr-radius': `${radius}px`,
          '--jr-h': `${h}px`,
          '--jr-font': `${font}px`,
          '--jr-px': `${px}px`
        }
      },
      list.map((it, i) =>
        React.createElement(
          'button',
          {
            key: it.value,
            ref: el => { chipRefs.current[i] = el; },
            type: 'button',
            role: 'radio',
            'aria-checked': i === at,
            tabIndex: i === at ? 0 : -1,
            disabled: disabled || !!it.disabled,
            className: 'jelly-radio__chip',
            'data-on': i === at ? 'true' : 'false',
            onClick: e => commit(i, e.detail === 0),
            onKeyDown: e => onKeyDown(e, i)
          },
          React.createElement(
            'span',
            { className: 'jelly-radio__skin' },
            it.icon ? React.createElement('span', { className: 'jelly-radio__icon' }, it.icon) : null,
            React.createElement('span', { className: 'jelly-radio__label' }, it.label)
          )
        )
      )
    );
  };
}

export function createTextPressureComponent(React) {
  const { useEffect, useLayoutEffect, useRef, useState } = React;
  const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

  const RIPPLE_LIFE = 1.3;
  const MAX_RIPPLES = 6;
  const WAVE_PERIOD = 3.2;
  const PULSE_PERIOD = 2.8;
  const PULSE_DEPTH = 0.42;

  const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const clamp01 = (v) => Math.min(1, Math.max(0, v));

  const getIdlePressure = (mode, position, clock, spread) => {
    if (mode === 'wave') {
      const crest = 0.5 + 0.5 * Math.cos(Math.PI * 2 * (position / spread - clock / WAVE_PERIOD));
      return crest * crest;
    }
    if (mode === 'pulse') {
      const lag = Math.abs(position - 0.5) * 0.4;
      const breath = 0.5 - 0.5 * Math.cos(Math.PI * 2 * (clock / PULSE_PERIOD - lag));
      return PULSE_DEPTH * breath * breath * (3 - 2 * breath);
    }
    return 0;
  };

  const getRipplePressure = (ripples, point, now, span) => {
    const band = Math.max(span * 0.14, 32);
    let total = 0;
    for (const ripple of ripples) {
      const age = (now - ripple.start) / 1000;
      if (age <= 0 || age >= RIPPLE_LIFE) continue;
      const offset = (dist(ripple, point) - age * span * 1.25) / band;
      if (offset <= -1 || offset >= 1) continue;
      const fade = 1 - age / RIPPLE_LIFE;
      const swell = (1 - offset * offset) ** 2 * fade * fade * Math.min(1, age / 0.06);
      total = 1 - (1 - total) * (1 - swell);
    }
    return total;
  };

  return function TextPressure({
    text = 'SimpPod',
    fontFamily = 'Roboto Flex',
    fontUrl = 'https://fonts.googleapis.com/css2?family=Roboto+Flex:opsz,wdth,wght@8..144,25..151,100..1000&display=swap',
    width = true,
    weight = true,
    italic = true,
    alpha = false,
    flex = true,
    stroke = false,
    scale = false,
    radius = 0.5,
    smoothing = 0.5,
    idle = 'wave',
    idleSpeed = 1,
    clickRipple = true,
    textColor = 'currentColor',
    pressureColor = '',
    strokeColor = '#ff375f',
    strokeWidth = 3,
    className = '',
    minFontSize = 36
  }) {
    const containerRef = useRef(null);
    const titleRef = useRef(null);
    const spansRef = useRef([]);
    const wakeRef = useRef(null);
    const visibleRef = useRef(true);
    const ripplesRef = useRef([]);
    const optionsRef = useRef({
      width, weight, italic, alpha, radius, smoothing, idle, idleSpeed, clickRipple, textColor, pressureColor
    });
    const mouseRef = useRef({ x: 0, y: 0 });
    const cursorRef = useRef({ x: 0, y: 0, seen: false });
    const [fontSize, setFontSize] = useState(minFontSize);
    const [scaleY, setScaleY] = useState(1);
    const chars = Array.from(text);

    useEffect(() => {
      optionsRef.current = {
        width, weight, italic, alpha, radius, smoothing, idle, idleSpeed, clickRipple, textColor, pressureColor
      };
      wakeRef.current?.();
    }, [width, weight, italic, alpha, radius, smoothing, idle, idleSpeed, clickRipple, textColor, pressureColor]);

    useEffect(() => {
      const container = containerRef.current;
      const cursor = cursorRef.current;
      const wake = () => wakeRef.current?.();
      const track = (x, y) => { cursor.x = x; cursor.y = y; cursor.seen = true; wake(); };
      const handleMouseMove = (e) => track(e.clientX, e.clientY);
      const handleTouch = (e) => { const t = e.touches[0]; if (t) track(t.clientX, t.clientY); };
      const handleLeave = () => { cursor.seen = false; wake(); };
      const handlePress = (e) => {
        if (!optionsRef.current.clickRipple) return;
        const ripples = ripplesRef.current;
        ripples.push({ x: e.clientX, y: e.clientY, start: performance.now() });
        if (ripples.length > MAX_RIPPLES) ripples.shift();
        wake();
      };

      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('touchstart', handleTouch, { passive: true });
      window.addEventListener('touchmove', handleTouch, { passive: true });
      window.addEventListener('touchend', handleLeave);
      window.addEventListener('touchcancel', handleLeave);
      window.addEventListener('scroll', wake, { passive: true, capture: true });
      document.documentElement.addEventListener('mouseleave', handleLeave);
      document.fonts?.addEventListener?.('loadingdone', wake);
      container?.addEventListener('pointerdown', handlePress);

      if (container) {
        const { left, top, width: w, height: h } = container.getBoundingClientRect();
        mouseRef.current.x = left + w / 2;
        mouseRef.current.y = top + h / 2;
        cursor.x = mouseRef.current.x;
        cursor.y = mouseRef.current.y;
      }

      const observer = new IntersectionObserver(([entry]) => {
        visibleRef.current = entry.isIntersecting;
        if (entry.isIntersecting) wake();
      });
      if (container) observer.observe(container);

      return () => {
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('touchstart', handleTouch);
        window.removeEventListener('touchmove', handleTouch);
        window.removeEventListener('touchend', handleLeave);
        window.removeEventListener('touchcancel', handleLeave);
        window.removeEventListener('scroll', wake, { capture: true });
        document.documentElement.removeEventListener('mouseleave', handleLeave);
        document.fonts?.removeEventListener?.('loadingdone', wake);
        container?.removeEventListener('pointerdown', handlePress);
        observer.disconnect();
      };
    }, []);

    useIsomorphicLayoutEffect(() => {
      const container = containerRef.current;
      if (!container) return;
      const resize = () => {
        const { width: containerW, height: containerH } = container.getBoundingClientRect();
        const nextFontSize = Math.max(chars.length ? containerW / (chars.length / 1.55) : minFontSize, minFontSize);
        setFontSize(nextFontSize);
        setScaleY(scale && containerH > 0 ? containerH / nextFontSize : 1);
      };
      resize();
      const observer = new ResizeObserver(resize);
      observer.observe(container);
      return () => observer.disconnect();
    }, [chars.length, minFontSize, scale]);

    useEffect(() => {
      const title = titleRef.current;
      const container = containerRef.current;
      if (!title || !container) return;

      const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
      const applied = [];
      let rafId = 0;
      let last = 0;
      let idleFrames = 0;
      let clock = 0;
      let engage = optionsRef.current.idle === 'wave' || optionsRef.current.idle === 'pulse' ? 0 : 1;

      const tick = (now) => {
        rafId = 0;
        const elapsed = last ? Math.min(now - last, 64) : 1000 / 60;
        last = now;
        const options = optionsRef.current;
        const idleMode =
          (options.idle === 'wave' || options.idle === 'pulse') && !motionQuery?.matches ? options.idle : 'none';
        const mouse = mouseRef.current;
        const cursor = cursorRef.current;
        const lag = 1000 * options.smoothing * options.smoothing;
        const follow = lag > 1 ? 1 - Math.exp(-elapsed / lag) : 1;
        mouse.x += (cursor.x - mouse.x) * follow;
        mouse.y += (cursor.y - mouse.y) * follow;

        let present = 1;
        if (idleMode !== 'none') {
          const box = container.getBoundingClientRect();
          const inside = cursor.x >= box.left && cursor.x <= box.right && cursor.y >= box.top && cursor.y <= box.bottom;
          present = cursor.seen && inside ? 1 : 0;
        }
        engage += (present - engage) * (1 - Math.exp(-elapsed / 320));
        if (Math.abs(present - engage) < 0.002) engage = present;
        const idling = idleMode !== 'none' && engage < 1;
        if (idling) clock += (elapsed / 1000) * options.idleSpeed;

        const ripples = ripplesRef.current;
        while (ripples.length && now - ripples[0].start > RIPPLE_LIFE * 1000) ripples.shift();

        const titleRect = title.getBoundingClientRect();
        const maxDist = Math.max(titleRect.width * options.radius, 1);
        const spread = Math.max(options.radius * 2, 0.2);
        const spans = spansRef.current;
        const centers = spans.map((span) => {
          if (!span) return null;
          const rect = span.getBoundingClientRect();
          return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        });

        let changed = false;
        spans.forEach((span, i) => {
          const center = centers[i];
          if (!span || !center) return;
          let pressure = clamp01(1 - dist(mouse, center) / maxDist);
          if (idling) {
            const position = (center.x - titleRect.left) / Math.max(titleRect.width, 1);
            const resting = getIdlePressure(idleMode, position, clock, spread);
            pressure = resting + (pressure - resting) * engage;
          }
          if (ripples.length) {
            const swell = getRipplePressure(ripples, center, now, titleRect.width);
            pressure = 1 - (1 - pressure) * (1 - swell);
          }
          const wdth = options.width ? Math.floor(25 + 126 * pressure) : 100;
          const wght = options.weight ? Math.floor(100 + 900 * pressure) : 400;
          const italVal = options.italic ? pressure.toFixed(2) : '0';
          const alphaVal = options.alpha ? (0.35 + 0.65 * pressure).toFixed(2) : '';
          const tint = Math.round((1 - (1 - pressure) * (1 - pressure)) * 100);
          const color = options.pressureColor
            ? `color-mix(in oklab, ${options.pressureColor} ${tint}%, ${options.textColor})`
            : '';
          const settings = `'wght' ${wght}, 'wdth' ${wdth}, 'ital' ${italVal}`;
          const previous = applied[i];
          if (
            !previous ||
            previous.span !== span ||
            previous.settings !== settings ||
            previous.alphaVal !== alphaVal ||
            previous.color !== color
          ) {
            span.style.fontVariationSettings = settings;
            span.style.opacity = alphaVal;
            span.style.color = color;
            applied[i] = { span, settings, alphaVal, color };
            changed = true;
          }
        });

        const moving = Math.abs(cursor.x - mouse.x) > 0.1 || Math.abs(cursor.y - mouse.y) > 0.1;
        const animating = moving || idling || engage !== present || ripples.length > 0;
        idleFrames = animating ? 0 : idleFrames + 1;
        if (animating || (changed && idleFrames < 60)) rafId = requestAnimationFrame(tick);
        else last = 0;
      };

      const wake = () => { if (!rafId && visibleRef.current) rafId = requestAnimationFrame(tick); };
      wakeRef.current = wake;
      wake();
      return () => { cancelAnimationFrame(rafId); wakeRef.current = null; };
    }, []);

    useEffect(() => { wakeRef.current?.(); }, [fontSize, scaleY, text, flex, fontFamily]);

    const titleStyle = {
      fontFamily,
      textTransform: 'uppercase',
      fontSize,
      lineHeight: 1,
      transform: `scale(1, ${scaleY})`,
      transformOrigin: 'center top',
      margin: 0,
      textAlign: 'center',
      userSelect: 'none',
      whiteSpace: 'nowrap',
      fontWeight: 100,
      width: '100%',
      color: textColor,
      display: flex ? 'flex' : undefined,
      justifyContent: flex ? 'space-between' : undefined,
      '--text-pressure-stroke-width': `${strokeWidth}px`,
      '--text-pressure-stroke-color': strokeColor
    };

    return React.createElement(
      'div',
      {
        ref: containerRef,
        style: { position: 'relative', width: '100%', height: '100%', background: 'transparent' }
      },
      React.createElement(
        'style',
        null,
        `@import url('${fontUrl}');
.text-pressure-title.is-stroke span { position: relative; }
.text-pressure-title.is-stroke span::after {
  content: attr(data-char);
  position: absolute; left: 0; top: 0;
  color: transparent; z-index: -1;
  -webkit-text-stroke-width: var(--text-pressure-stroke-width);
  -webkit-text-stroke-color: var(--text-pressure-stroke-color);
}`
      ),
      React.createElement(
        'h1',
        {
          ref: titleRef,
          'aria-label': text,
          className: `text-pressure-title ${stroke ? 'is-stroke' : ''} ${className}`,
          style: titleStyle
        },
        chars.map((char, i) =>
          React.createElement(
            'span',
            {
              key: i,
              ref: (el) => { spansRef.current[i] = el; },
              'data-char': char,
              'aria-hidden': 'true',
              style: { display: 'inline-block' }
            },
            char === ' ' ? '\u00A0' : char
          )
        )
      )
    );
  };
}


