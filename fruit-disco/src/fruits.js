// Cartoon fruit characters, drawn with canvas paths in a unit space (body roughly within -1..1).
// Each fruit: draw(ctx) for the body, plus where its face, arms and legs attach.

const TAU = Math.PI * 2;

function radial(ctx, x, y, r, inner, outer) {
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  return g;
}

function ellipse(ctx, x, y, rx, ry, fill, rot = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rot, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function leaf(ctx, x, y, rot, len = 0.35, color = '#3fbf3f') {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(len * 0.5, -len * 0.45, len, 0);
  ctx.quadraticCurveTo(len * 0.5, len * 0.45, 0, 0);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function shine(ctx, x, y, rx, ry, rot = -0.6) { ellipse(ctx, x, y, rx, ry, 'rgba(255,255,255,0.45)', rot); }

export const FRUITS = {
  strawberry: {
    color: '#ff3b5c', arm: 0.78, armY: 0.05, legX: 0.25, legY: 0.8, face: [0, 0.05],
    draw(ctx) {
      ctx.beginPath();
      ctx.moveTo(0, -0.72);
      ctx.bezierCurveTo(0.95, -1.0, 1.1, 0.15, 0, 1.0);
      ctx.bezierCurveTo(-1.1, 0.15, -0.95, -1.0, 0, -0.72);
      ctx.fillStyle = radial(ctx, 0, -0.1, 1.1, '#ff6b81', '#e0193a');
      ctx.fill();
      ctx.fillStyle = '#ffe680';
      for (const [sx, sy] of [[-0.55, -0.45], [0.55, -0.45], [-0.62, 0.05], [0.62, 0.05], [-0.4, 0.45], [0.4, 0.45], [0, 0.7], [-0.2, -0.55], [0.2, -0.55]]) {
        ellipse(ctx, sx, sy, 0.035, 0.06, '#ffe680');
      }
      for (let i = 0; i < 6; i++) leaf(ctx, 0, -0.78, -Math.PI / 2 + (i - 2.5) * 0.45, 0.42, i % 2 ? '#2fae3a' : '#45c94a');
      ctx.fillStyle = '#2f8f2f';
      ctx.fillRect(-0.04, -1.05, 0.08, 0.25);
      shine(ctx, -0.5, -0.35, 0.12, 0.22);
    },
  },

  banana: {
    color: '#ffd93b', arm: 0.75, armY: 0.1, legX: 0.3, legY: 0.62, face: [0.05, 0.12],
    draw(ctx) {
      ctx.lineCap = 'round';
      const curve = (w, color, dy = 0) => {
        ctx.beginPath();
        ctx.moveTo(-0.78, -0.62 + dy);
        ctx.quadraticCurveTo(-0.55, 0.85 + dy, 0.82, 0.38 + dy);
        ctx.lineWidth = w;
        ctx.strokeStyle = color;
        ctx.stroke();
      };
      curve(0.78, '#e0b21a');
      curve(0.66, '#ffd93b', -0.04);
      curve(0.2, 'rgba(255,255,255,0.35)', -0.2);
      ellipse(ctx, -0.8, -0.72, 0.09, 0.14, '#6b4a1e', 0.3);
      ellipse(ctx, 0.95, 0.38, 0.1, 0.08, '#4a3215');
    },
  },

  orange: {
    color: '#ff9a1f', arm: 0.9, armY: 0.1, legX: 0.32, legY: 0.85, face: [0, 0.08],
    draw(ctx) {
      ctx.beginPath();
      ctx.arc(0, 0, 0.95, 0, TAU);
      ctx.fillStyle = radial(ctx, 0, 0, 1, '#ffc05a', '#f07a0a');
      ctx.fill();
      ctx.fillStyle = 'rgba(200,90,0,0.25)';
      for (let i = 0; i < 14; i++) {
        const a = i * 2.4, r = 0.3 + (i % 5) * 0.13;
        ellipse(ctx, Math.cos(a) * r, Math.sin(a) * r, 0.025, 0.025, 'rgba(200,90,0,0.25)');
      }
      leaf(ctx, 0.05, -0.92, -0.5, 0.45);
      ellipse(ctx, 0, -0.93, 0.07, 0.05, '#5c7a2a');
      shine(ctx, -0.45, -0.45, 0.14, 0.24);
    },
  },

  watermelon: {
    color: '#ff4f6d', arm: 1.0, armY: -0.15, legX: 0.35, legY: 0.75, face: [0, -0.05],
    draw(ctx) {
      // Wedge with the curved rind at the bottom, flat top.
      ctx.beginPath();
      ctx.moveTo(-1.15, -0.45);
      ctx.lineTo(1.15, -0.45);
      ctx.arc(0, -0.45, 1.15, 0, Math.PI);
      ctx.fillStyle = '#2e9e3e';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-1.02, -0.45);
      ctx.arc(0, -0.45, 1.02, Math.PI, 0, true);
      ctx.fillStyle = '#e8ffd0';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-0.95, -0.45);
      ctx.arc(0, -0.45, 0.95, Math.PI, 0, true);
      ctx.fillStyle = radial(ctx, 0, -0.3, 1, '#ff8098', '#f02d50');
      ctx.fill();
      ctx.fillStyle = '#2a1a1a';
      for (const [sx, sy] of [[-0.6, -0.15], [0.6, -0.15], [-0.35, 0.25], [0.35, 0.25], [0, 0.38], [-0.7, -0.35], [0.7, -0.35]]) {
        ellipse(ctx, sx, sy, 0.04, 0.07, '#2a1a1a', sx * 0.6);
      }
    },
  },

  grapes: {
    color: '#9b4dff', arm: 0.85, armY: -0.1, legX: 0.18, legY: 0.85, face: [0, -0.05],
    draw(ctx) {
      ctx.fillStyle = '#5a8f2a';
      ctx.fillRect(-0.04, -1.1, 0.08, 0.3);
      leaf(ctx, 0.02, -0.95, -0.2, 0.5, '#4fb33a');
      const rows = [[-0.6, -0.2, 0.2, 0.6], [-0.4, 0, 0.4], [-0.2, 0.2], [0]];
      rows.forEach((row, ri) => {
        for (const gx of row) {
          const gy = -0.6 + ri * 0.42;
          ctx.beginPath();
          ctx.arc(gx * 1.15, gy, 0.3, 0, TAU);
          ctx.fillStyle = radial(ctx, gx * 1.15, gy, 0.32, '#c78bff', '#7a2fe0');
          ctx.fill();
          shine(ctx, gx * 1.15 - 0.1, gy - 0.1, 0.05, 0.08);
        }
      });
      // Big friendly middle grape for the face.
      ctx.beginPath();
      ctx.arc(0, -0.05, 0.5, 0, TAU);
      ctx.fillStyle = radial(ctx, 0, -0.05, 0.52, '#d29cff', '#8a3cf0');
      ctx.fill();
    },
    faceScale: 0.8,
  },

  pineapple: {
    color: '#ffc928', arm: 0.75, armY: 0.2, legX: 0.3, legY: 0.95, face: [0, 0.2],
    draw(ctx) {
      for (let i = 0; i < 7; i++) {
        const a = -Math.PI / 2 + (i - 3) * 0.28;
        ctx.save();
        ctx.translate(0, -0.6);
        ctx.rotate(a + Math.PI / 2);
        ctx.beginPath();
        ctx.moveTo(-0.12, 0);
        ctx.lineTo(0, -0.75 + Math.abs(i - 3) * 0.12);
        ctx.lineTo(0.12, 0);
        ctx.fillStyle = i % 2 ? '#2d9a3c' : '#47c24f';
        ctx.fill();
        ctx.restore();
      }
      ctx.beginPath();
      ctx.ellipse(0, 0.2, 0.75, 0.88, 0, 0, TAU);
      ctx.fillStyle = radial(ctx, 0, 0.2, 0.95, '#ffe066', '#f0a500');
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.strokeStyle = 'rgba(170,100,0,0.45)';
      ctx.lineWidth = 0.035;
      for (let k = -4; k <= 4; k++) {
        ctx.beginPath(); ctx.moveTo(k * 0.3 - 1, -0.8); ctx.lineTo(k * 0.3 + 1, 1.2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(k * 0.3 + 1, -0.8); ctx.lineTo(k * 0.3 - 1, 1.2); ctx.stroke();
      }
      ctx.restore();
    },
  },

  apple: {
    color: '#ff2a2a', arm: 0.9, armY: 0.1, legX: 0.3, legY: 0.82, face: [0, 0.12],
    draw(ctx) {
      ctx.beginPath();
      ctx.moveTo(0, -0.62);
      ctx.bezierCurveTo(0.55, -1.0, 1.15, -0.55, 0.95, 0.2);
      ctx.bezierCurveTo(0.8, 0.85, 0.35, 1.0, 0, 0.88);
      ctx.bezierCurveTo(-0.35, 1.0, -0.8, 0.85, -0.95, 0.2);
      ctx.bezierCurveTo(-1.15, -0.55, -0.55, -1.0, 0, -0.62);
      ctx.fillStyle = radial(ctx, 0, 0, 1.1, '#ff6a5a', '#d10f1f');
      ctx.fill();
      ctx.strokeStyle = '#6b3f1a';
      ctx.lineWidth = 0.08;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, -0.62); ctx.quadraticCurveTo(0.05, -0.85, 0.15, -1.0); ctx.stroke();
      leaf(ctx, 0.1, -0.85, -0.4, 0.45);
      shine(ctx, -0.5, -0.3, 0.13, 0.24);
    },
  },

  lemon: {
    color: '#fff04a', arm: 1.0, armY: 0.05, legX: 0.3, legY: 0.68, face: [0, 0.05],
    draw(ctx) {
      ctx.beginPath();
      ctx.moveTo(-1.08, 0);
      ctx.bezierCurveTo(-0.95, -0.95, 0.95, -0.95, 1.08, 0);
      ctx.bezierCurveTo(0.95, 0.95, -0.95, 0.95, -1.08, 0);
      ctx.fillStyle = radial(ctx, 0, 0, 1.1, '#fff9a0', '#f2d000');
      ctx.fill();
      leaf(ctx, 0.2, -0.7, -0.8, 0.4);
      shine(ctx, -0.45, -0.35, 0.12, 0.22, -1.0);
    },
  },
};

export const FRUIT_NAMES = Object.keys(FRUITS);

/**
 * The face. mood: 'normal' | 'happy' (^^ eyes, big open grin). blink: 0..1 (1 = eyes shut).
 * sing: 0..1 opens the mouth in time with the music.
 */
export function drawFace(ctx, { mood = 'normal', blink = 0, sing = 0, look = 0 } = {}) {
  const ink = '#2a1020';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Cheeks.
  ellipse(ctx, -0.42, 0.2, 0.15, 0.09, 'rgba(255,90,140,0.55)');
  ellipse(ctx, 0.42, 0.2, 0.15, 0.09, 'rgba(255,90,140,0.55)');
  // Eyes.
  for (const ex of [-0.27, 0.27]) {
    if (mood === 'happy') {
      ctx.beginPath();
      ctx.arc(ex, -0.08, 0.12, Math.PI * 1.1, Math.PI * 1.9);
      ctx.lineWidth = 0.07;
      ctx.strokeStyle = ink;
      ctx.stroke();
    } else {
      const ry = 0.17 * (1 - blink * 0.9);
      ellipse(ctx, ex, -0.1, 0.13, ry, '#fff');
      if (blink < 0.6) {
        ellipse(ctx, ex + look * 0.04, -0.07, 0.085, Math.min(0.11, ry * 0.75), ink);
        ellipse(ctx, ex + look * 0.04 - 0.03, -0.12, 0.03, 0.03, '#fff');
      }
    }
  }
  // Mouth.
  const open = mood === 'happy' ? 1 : sing;
  ctx.beginPath();
  if (open > 0.05) {
    ctx.moveTo(-0.2, 0.17);
    ctx.quadraticCurveTo(0, 0.17 + 0.32 * (0.5 + open * 0.5), 0.2, 0.17);
    ctx.closePath();
    ctx.fillStyle = '#7a1030';
    ctx.fill();
    ellipse(ctx, 0, 0.27 + open * 0.05, 0.08, 0.05 * open, '#ff7a9a');
  } else {
    ctx.moveTo(-0.17, 0.18);
    ctx.quadraticCurveTo(0, 0.33, 0.17, 0.18);
    ctx.lineWidth = 0.06;
    ctx.strokeStyle = ink;
    ctx.stroke();
  }
}
