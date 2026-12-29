// Moldura do editor: barra de menus, painéis em abas, atalhos e barra de ferramentas.
// Os comandos moram nos botões da tela; menus e atalhos apenas os acionam.

const $ = (id) => document.getElementById(id);
const narrow = matchMedia('(max-width: 760px)');
let api;

const press = (id) => () => $(id).click();
const cmd = (id, label, keys) => ({ label, keys, run: press(id), off: () => $(id).disabled });
const needsArt = (label, run, keys) => ({ label, keys, run, off: () => !api.view().art });
const group = (name, label) => needsArt(label, () => openGroup(name));
/** Itens que dependem de uma área selecionada na arte aberta. */
const selected = (label, run, keys) => ({ label, keys, run, off: () => !document.body.classList.contains('selected') });
/** Itens do texto, forma ou imagem escolhido na arte aberta. */
const chosen = (label, what, keys) => ({ label, keys, run: () => api.act(what), off: () => !api.hasObject() });
const LINE = null;

const MENUS = {
  Arquivo: () => [
    { label: 'Nova arte em branco…', keys: 'Alt+N', run: () => api.newArt() },
    cmd('add', 'Abrir artes…', 'Ctrl+O'),
    { label: 'Colocar imagem na arte…', run: press('placeIt') },
    { label: 'Nova folha', run: press('clear') },
    LINE,
    cmd('save', 'Salvar como…', 'Ctrl+S'),
    needsArt('Baixar só esta arte', press('saveOne')),
  ],
  Editar: () => [
    cmd('undo', 'Desfazer', 'Ctrl+Z'),
    cmd('redo', 'Refazer', 'Ctrl+Shift+Z'),
    LINE,
    { label: 'Medidas da arte', keys: 'Ctrl+T', run: transform, off: () => !api.view().art },
    needsArt('Girar 90°', press('turn')),
    LINE,
    selected('Preencher seleção', () => api.arts.fillSelection(), 'Alt+Backspace'),
    selected('Apagar seleção', () => api.arts.clearSelection(), 'Delete'),
    LINE,
    { label: 'Encaixar todas as artes', run: press('pack'), off: () => $('pack').disabled },
    { label: 'Encaixe automático', run: press('autoPack'), on: api.view().auto },
  ],
  Imagem: () => [
    group('color', 'Cor e nitidez…'),
    group('clean', 'Fundo e limpeza…'),
    group('solid', 'Semitransparência…'),
    LINE,
    needsArt('Cortar a arte', () => api.setTool('crop'), 'C'),
    selected('Cortar pela seleção', () => api.arts.cropToSelection()),
    LINE,
    needsArt('Tamanho da tela da arte…', () => api.canvasSize()),
    { label: 'Tamanho da folha…', run: () => openPanel('sheet', true) },
    { label: 'Virar a folha', run: press('flip'), off: () => $('flip').disabled },
    LINE,
    needsArt('Análise da arte', () => openPanel('report', true)),
  ],
  Camada: () => [
    needsArt('Editar arte', press('retouchIt')),
    group('edits', 'Lista de retoques…'),
    LINE,
    chosen('Duplicar objeto', 'dup', 'Ctrl+J'),
    chosen('Subir objeto', 'up', 'Ctrl+]'),
    chosen('Descer objeto', 'down', 'Ctrl+['),
    chosen('Excluir objeto', 'del', 'Delete'),
    LINE,
    chosen('Pintar máscara', 'mask', 'Q'),
    selected('Máscara pela seleção', () => api.arts.maskSelection()),
    chosen('Tirar máscara', 'unmask'),
    LINE,
    needsArt('Duplicar na folha', press('dup')),
    needsArt('Criar outra versão', press('variant')),
    needsArt(api.view().art?.hidden ? 'Mostrar camada' : 'Ocultar camada', api.toggleArt, 'Ctrl+,'),
    needsArt('Excluir da folha', press('del')),
    LINE,
    group('edge', 'Contorno e brilho…'),
    group('knock', 'Vazar ou separar uma cor…'),
    LINE,
    { label: 'Usar ajustes em todas as artes', run: press('toAll'), off: () => !api.view().art || $('toAll').hidden },
    needsArt('Voltar ao original', press('autoOff')),
  ],
  Selecionar: () => [
    needsArt('Selecionar a imagem toda', () => inArt(() => api.arts.selectAll()), 'Ctrl+A'),
    needsArt('Selecionar o que está visível', () => inArt(() => api.arts.selectVisible())),
    selected('Inverter seleção', () => api.arts.invertSelection(), 'Ctrl+Shift+I'),
    selected('Expandir 1 pixel', () => api.arts.growSelection(1)),
    selected('Contrair 1 pixel', () => api.arts.growSelection(-1)),
    LINE,
    needsArt('Desmarcar', deselect, 'Ctrl+D'),
    { label: 'Camada acima', keys: 'Alt+]', run: () => api.step(1), off: () => !$('arts').children.length },
    { label: 'Camada abaixo', keys: 'Alt+[', run: () => api.step(-1), off: () => !$('arts').children.length },
  ],
  Filtro: () => [
    ...[...$('recipe').children].flatMap((node) =>
      node.tagName === 'OPTGROUP'
        ? [{ title: node.label }, ...[...node.children].map(recipeItem)]
        : [recipeItem(node)],
    ),
    LINE,
    { title: 'Desfoque' },
    needsArt('Desfoque gaussiano…', () => api.openBlur('gauss')),
    needsArt('Desfoque de movimento…', () => api.openBlur('motion')),
    needsArt('Desfoque de zoom…', () => api.openBlur('zoom')),
    LINE,
    group('ht', 'Halftone (retícula)…'),
    group('wear', 'Moldura e desgaste…'),
    group('vent', 'Respiros na tinta…'),
  ],
  Exibir: () => [
    { label: 'Aproximar', keys: 'Ctrl++', run: () => api.setZoom(1.4) },
    { label: 'Afastar', keys: 'Ctrl+-', run: () => api.setZoom(1 / 1.4) },
    { label: 'Folha inteira', keys: 'Ctrl+0', run: press('zoomSheet') },
    { label: 'Encaixar arte na tela', keys: 'Ctrl+1', run: press('zoomArt'), off: () => $('zoomArt').disabled },
    LINE,
    needsArt('Ver na camiseta', press('wearIt')),
    needsArt('Antes e depois', press('inspect')),
    LINE,
    { title: 'Ver a folha sobre' },
    ...[...$('shirt').options].map((o) => ({
      label: o.text[0].toUpperCase() + o.text.slice(1),
      on: o.selected,
      run: () => {
        $('shirt').value = o.value;
        $('shirt').dispatchEvent(new Event('change'));
      },
    })),
  ],
  Janela: () => [
    ...tabs().map((t) => ({ label: t.textContent, on: isOpen(t.dataset.panel), run: () => openPanel(t.dataset.panel, true) })),
    LINE,
    { label: 'Mostrar painéis', keys: 'F7', on: !collapsed(), run: togglePanels },
    ...(narrow.matches ? [] : [{ label: 'Nomes das ferramentas', on: !document.body.classList.contains('slim'), run: press('slim') }]),
  ],
  Ajuda: () => [
    { label: 'Atalhos e dúvidas', keys: 'F1', run: () => $('help').showModal() },
    LINE,
    ...[...document.querySelectorAll('.canal a')].map((a) => ({ label: `Versão: ${a.textContent}`, on: a.hasAttribute('aria-current'), run: () => a.click() })),
  ],
};

const recipeItem = (o) => ({
  label: o.text,
  off: () => !api.view().art || $('autoRedo').disabled,
  on: api.view().art?.recipe === o.value,
  run: () => api.recipe(o.value),
});

/** Abre a arte com a ferramenta de seleção, se ela ainda não estiver aberta. */
function inArt(run) {
  if (!api.view().editing) api.setTool('select');
  if (api.view().editing) run();
}
function deselect() {
  if (document.body.classList.contains('selected')) api.arts.setSelection(null);
  else if (!api.view().editing) api.deselect();
}
/** Delete apaga a área selecionada na arte aberta; na folha, exclui a arte. */
const erase = () => api.remove();
function pickKind(tool, kind) {
  api.arts.setKind(tool, kind);
  api.setTool(tool);
}

function transform() {
  openPanel('props', true);
  if (api.hasObject()) return document.querySelector('#obBox [data-ob=w]').focus();
  $('artW').focus();
  $('artW').select();
}

/* ---------- menus ---------- */

let opened = null; // botão do menu aberto

function openMenu(button, focusFirst) {
  closeMenu();
  opened = button;
  button.setAttribute('aria-expanded', 'true');
  const menu = $('menu');
  menu.setAttribute('aria-label', button.textContent);
  menu.replaceChildren(
    ...MENUS[button.textContent]().map((item) => {
      if (!item) return document.createElement('hr');
      if (item.title) {
        const p = document.createElement('p');
        p.textContent = item.title;
        return p;
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.tabIndex = -1;
      b.setAttribute('role', 'on' in item ? 'menuitemcheckbox' : 'menuitem');
      if ('on' in item) b.setAttribute('aria-checked', Boolean(item.on));
      b.disabled = Boolean(item.off?.());
      const label = document.createElement('span');
      label.textContent = item.label;
      b.append(label);
      if (item.keys) {
        const keys = document.createElement('kbd');
        keys.textContent = item.keys;
        b.append(keys);
      }
      b.addEventListener('click', () => {
        closeMenu();
        item.run();
      });
      return b;
    }),
  );
  menu.hidden = false;
  const at = button.getBoundingClientRect();
  menu.style.left = `${Math.max(0, Math.min(at.left, innerWidth - menu.offsetWidth - 4))}px`;
  menu.style.top = `${at.bottom}px`;
  menu.style.maxHeight = `${innerHeight - at.bottom - 8}px`;
  menu.scrollTop = 0;
  if (focusFirst) menu.querySelector('button:enabled')?.focus();
}

function closeMenu() {
  if (!opened) return;
  opened.setAttribute('aria-expanded', 'false');
  if ($('menu').contains(document.activeElement)) opened.focus();
  opened = null;
  $('menu').hidden = true;
}

function buildMenus() {
  const bar = $('menubar');
  for (const name of Object.keys(MENUS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = name;
    b.tabIndex = bar.children.length ? -1 : 0;
    b.setAttribute('role', 'menuitem');
    b.setAttribute('aria-haspopup', 'menu');
    b.setAttribute('aria-expanded', 'false');
    b.addEventListener('click', (e) => (opened === b ? closeMenu() : openMenu(b, e.detail === 0)));
    // Com um menu aberto, passar o mouse troca de menu.
    b.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && opened && opened !== b && openMenu(b));
    bar.append(b);
  }
  const neighbour = (b, by) => bar.children[([...bar.children].indexOf(b) + by + bar.children.length) % bar.children.length];
  bar.addEventListener('keydown', (e) => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (by) {
      const next = neighbour(e.target, by);
      next.focus();
      if (opened) openMenu(next);
    } else if (e.key === 'ArrowDown') openMenu(e.target, true);
    else return;
    e.preventDefault();
  });
  $('menu').addEventListener('keydown', (e) => {
    const items = [...$('menu').querySelectorAll('button:enabled')];
    const at = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') items[(at + 1) % items.length].focus();
    else if (e.key === 'ArrowUp') items[(at - 1 + items.length) % items.length].focus();
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') openMenu(neighbour(opened, e.key === 'ArrowRight' ? 1 : -1), true);
    else if (e.key === 'Tab') return closeMenu();
    else return;
    e.preventDefault();
  });
  document.addEventListener('pointerdown', (e) => opened && !e.target.closest('#menu, #menubar') && closeMenu());
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeMenu());
  bar.addEventListener('scroll', closeMenu);
  window.addEventListener('resize', closeMenu);
}

/* ---------- painéis ---------- */

const tabs = () => [...document.querySelectorAll('[role=tab]')];
const isOpen = (name) => !collapsed() && !$(`panel-${name}`).hidden;
const collapsed = () => document.body.classList.contains('nopanels');
let last = 'layers';

export function showPanels(on) {
  document.body.classList.toggle('nopanels', !on);
  markPanels();
}
const togglePanels = () => showPanels(collapsed());

/** Mostra um painel. No celular há um por vez; no computador, um em cada grupo. */
export function openPanel(name, reveal = true) {
  if (reveal) document.body.classList.remove('nopanels');
  last = name;
  const card = $(`tab-${name}`).closest('.card');
  for (const t of (narrow.matches ? document : card).querySelectorAll('[role=tab]')) $(`panel-${t.dataset.panel}`).hidden = t.dataset.panel !== name;
  markPanels();
}

function markPanels() {
  for (const t of tabs()) {
    const on = !$(`panel-${t.dataset.panel}`).hidden;
    t.setAttribute('aria-selected', on);
    t.tabIndex = on ? 0 : -1;
    document.querySelector(`[data-rail=${t.dataset.panel}]`).setAttribute('aria-pressed', on && !collapsed());
  }
}

export function openGroup(name) {
  openPanel('adjust');
  const el = document.querySelector(`.group[data-group=${name}]`);
  el.open = true;
  el.scrollIntoView({ block: 'start' });
}

function arrangePanels() {
  if (narrow.matches) return openPanel(last, false);
  for (const card of document.querySelectorAll('.card')) {
    const mine = [...card.querySelectorAll('[role=tab]')].map((t) => t.dataset.panel);
    openPanel(mine.includes(last) ? last : mine[0], false);
  }
}

/* ---------- atalhos ---------- */

const KEYS = [
  ['ctrl+o', press('add')],
  ['ctrl+s', press('save')],
  ['ctrl+j', () => api.duplicate()],
  ['alt+n', () => api.newArt()],
  ['ctrl+]', () => api.act('up')],
  ['ctrl+[', () => api.act('down')],
  ['t', () => api.setTool('text')],
  ['p', () => api.setTool('pen')],
  ['q', () => api.setTool('mask')],
  ['u', () => api.setTool('shape')],
  ['ctrl+t', transform],
  ['ctrl+d', deselect],
  ['ctrl+a', () => inArt(() => api.arts.selectAll())],
  ['ctrl+shift+i', () => api.arts.invertSelection()],
  ['alt+backspace', () => api.view().editing && api.arts.fillSelection()],
  ['ctrl+,', () => api.toggleArt()],
  ['ctrl+0', press('zoomSheet')],
  ['ctrl+1', press('zoomArt')],
  ['ctrl+=', () => api.setZoom(1.4)],
  ['ctrl++', () => api.setZoom(1.4)],
  ['ctrl+-', () => api.setZoom(1 / 1.4)],
  ['alt+]', () => api.step(1)],
  ['alt+[', () => api.step(-1)],
  ['delete', erase],
  ['backspace', erase],
  ['f1', () => $('help').showModal()],
  ['f7', togglePanels],
  ['v', () => api.setTool('move')],
  ['i', () => api.setTool('pick')],
  ['h', () => api.setTool('hand')],
  ['z', () => api.setTool('zoom')],
  ['m', () => pickKind('select', api.arts.kindOf('select') === 'rect' && api.view().tool === 'select' ? 'ellipse' : 'rect')],
  ['l', () => pickKind('select', 'lasso')],
  ['w', () => pickKind('select', 'wand')],
  ['c', () => api.setTool('crop')],
  ['j', () => api.setTool('heal')],
  ['b', () => api.setTool('brush')],
  ['s', () => api.setTool('clone')],
  ['e', () => api.setTool('eraser')],
  ['g', () => api.setTool('bucket')],
  ['r', () => api.setTool('focus')],
  ['o', () => api.setTool('tone')],
  ['x', () => api.arts.swapColors()],
  ['d', () => api.arts.resetColors()],
  ['[', () => api.arts.nudgeSize(1 / 1.2)],
  [']', () => api.arts.nudgeSize(1.2)],
];
const NEEDS_ART = new Set(['ctrl+j', 'ctrl+t', 'ctrl+d', 'ctrl+,', 'delete', 'backspace', 'i', 'ctrl+a', 'm', 'l', 'w', 'c', 'j', 'b', 's', 'e', 'g', 'r', 'o', 'q']);

function onKey(e) {
  if (e.defaultPrevented || document.querySelector('dialog[open]') || e.target.closest('textarea')) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const plain = !ctrl && !e.altKey;
  if (plain && !/^F\d/.test(e.key) && e.target.closest('input:not([type=checkbox], [type=range]), select, [role=menu]')) return;
  const combo = `${ctrl ? 'ctrl+' : ''}${e.altKey ? 'alt+' : ''}${ctrl && e.shiftKey && /^[a-z]$/i.test(e.key) ? 'shift+' : ''}${e.key.toLowerCase()}`;
  const run = KEYS.find(([k]) => k === combo)?.[1];
  if (!run) return;
  e.preventDefault();
  const { art } = api.view();
  if (NEEDS_ART.has(combo) && (!art || (/^[a-z]$/.test(combo) && art.hidden))) return;
  closeMenu();
  run();
}

const HELP = [
  ['V', 'Mover, girar e dimensionar'], ['T', 'Texto'], ['U', 'Formas'], ['P', 'Caneta (Enter conclui, Esc cancela)'], ['Q', 'Máscara do objeto escolhido'], ['Alt+N', 'Nova arte em branco'], ['M, L, W', 'Seleção, laço e varinha'], ['C', 'Corte'], ['J', 'Recuperação'], ['B', 'Pincel'], ['S', 'Carimbo (Alt e clique define a origem)'], ['E', 'Borracha'], ['G', 'Balde'], ['R', 'Desfoque, nitidez e borrar'], ['O', 'Clarear, escurecer e esponja'],
  ['[ e ]', 'Tamanho do pincel'], ['X e D', 'Trocar e restaurar as cores'], ['Ctrl+D', 'Desmarcar'], ['I', 'Conta-gotas'], ['H ou espaço', 'Mão'], ['Z', 'Zoom (Alt afasta)'], ['Roda do mouse', 'Zoom no ponto'],
  ['Setas', 'Mover a arte 1 mm (Shift: 1 cm)'], ['Ctrl+T', 'Medidas da arte'], ['Ctrl+J', 'Duplicar'], ['Ctrl+] e Ctrl+[', 'Subir e descer o objeto'], ['Ctrl+,', 'Mostrar ou ocultar camada'],
  ['Ctrl+Z', 'Desfazer'], ['Ctrl+Shift+Z', 'Refazer'], ['Ctrl+0', 'Folha inteira'], ['Ctrl+1', 'Encaixar arte na tela'], ['F7', 'Mostrar ou esconder painéis'],
];

/* ---------- início ---------- */

/** Nomes dos botões à mostra ou só ícones; a escolha fica no navegador. */
function setSlim(on) {
  document.body.classList.toggle('slim', on);
  $('slim').setAttribute('aria-expanded', !on);
  $('slim').querySelector('use').setAttribute('href', `img/icones.svg#chevrons-${on ? 'right' : 'left'}`);
}

export function initShell(given) {
  api = given;
  buildMenus();
  for (const b of document.querySelectorAll('[data-do]')) b.addEventListener('click', press(b.dataset.do));
  for (const b of document.querySelectorAll('[data-open-group]')) b.addEventListener('click', () => openGroup(b.dataset.openGroup));
  for (const t of tabs()) t.addEventListener('click', () => openPanel(t.dataset.panel));
  for (const list of document.querySelectorAll('[role=tablist]')) {
    list.addEventListener('keydown', (e) => {
      const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!by) return;
      const all = [...list.children];
      const next = all[(all.indexOf(e.target) + by + all.length) % all.length];
      next.focus();
      openPanel(next.dataset.panel);
    });
  }
  // Tocar no ícone do painel que já está aberto recolhe os painéis.
  for (const b of document.querySelectorAll('[data-rail]')) b.addEventListener('click', () => (isOpen(b.dataset.rail) ? togglePanels() : openPanel(b.dataset.rail)));
  let slim = false;
  try {
    slim = localStorage.getItem('folha-dtf-slim') === '1';
  } catch {} // sem armazenamento, começa com os nomes
  setSlim(slim);
  $('slim').addEventListener('click', () => {
    slim = !slim;
    setSlim(slim);
    try {
      localStorage.setItem('folha-dtf-slim', slim ? '1' : '0');
    } catch {}
  });
  $('keys').replaceChildren(
    ...HELP.flatMap(([key, what]) => {
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = key;
      dd.textContent = what;
      return [dt, dd];
    }),
  );
  $('helpClose').addEventListener('click', () => $('help').close());
  document.addEventListener('keydown', onKey);
  narrow.addEventListener('change', arrangePanels);
  arrangePanels();
}

/** Título da aba do documento, como nos editores de imagem: nome, zoom e camada. */
export function syncShell() {
  const { zoomed, sheet, name, editing } = api.view();
  $('docTab').textContent = editing ? `Folha ${sheet}` : `Folha ${sheet} @ ${zoomed}% (${name ? `${name}, ` : ''}RGB/8)`;
  $('sheetTab').setAttribute('aria-current', editing ? 'false' : 'page');
  $('artTab').hidden = !editing;
  if (editing) $('artTabName').textContent = `${name} @ ${zoomed}% (RGB/8)`;
}
