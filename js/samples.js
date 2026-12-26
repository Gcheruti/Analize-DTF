// Artes de exemplo, desenhadas na hora, para o editor abrir já em uso.

const make = (w, h, scale, draw) => {
  const c = document.createElement('canvas');
  c.width = w * scale;
  c.height = h * scale;
  const g = c.getContext('2d');
  g.scale(scale, scale);
  draw(g);
  return c;
};

const sun = () =>
  make(1200, 1200, 2, (g) => {
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 1200, 1200);
    g.save();
    g.beginPath();
    g.arc(600, 600, 540, 0, 7);
    g.clip();
    g.fillStyle = '#ff5a1f';
    g.fillRect(0, 0, 1200, 1200);
    g.fillStyle = '#ffd400';
    g.beginPath();
    g.arc(600, 560, 260, 0, 7);
    g.fill();
    ['#0077c8', '#00458b', '#001f4d'].forEach((color, i) => {
      const y = 700 + i * 130;
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(0, y);
      for (let x = 0; x < 1200; x += 200) g.quadraticCurveTo(x + 50 + i * 20, y - 110, x + 200, y);
      g.lineTo(1200, 1200);
      g.lineTo(0, 1200);
      g.fill();
    });
    g.restore();
  });

const bolt = () =>
  make(800, 1150, 1.5, (g) => {
    const path = [[470, 40], [90, 640], [370, 640], [280, 1110], [710, 450], [420, 450]];
    g.lineJoin = 'round';
    g.beginPath();
    path.forEach(([x, y]) => g.lineTo(x, y));
    g.closePath();
    g.lineWidth = 60;
    g.strokeStyle = '#141414';
    g.stroke();
    g.fillStyle = '#ffd400';
    g.fill();
    g.save();
    g.clip();
    g.fillStyle = '#ff9d00';
    g.beginPath();
    [[470, 450], [710, 450], [280, 1110], [430, 640]].forEach(([x, y]) => g.lineTo(x, y));
    g.fill();
    g.restore();
  });

const word = () =>
  make(2000, 640, 1.6, (g) => {
    g.font = '800 430px Archivo, "Arial Black", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 70;
    g.strokeStyle = '#141414';
    g.strokeText('BORA!', 1000, 330, 1880);
    g.fillStyle = '#e6007e';
    g.fillText('BORA!', 1000, 330, 1880);
  });

export const samples = () => [
  { name: 'Pôr do sol', canvas: sun(), w: 20, qty: 2, prep: { settings: { bg: true }, done: ['Fundo liso removido.'] } },
  { name: 'Raio', canvas: bolt(), w: 9, qty: 4, prep: { settings: {}, done: [] } },
  { name: 'Bora', canvas: word(), w: 26, qty: 2, prep: { settings: {}, done: [] } },
];
