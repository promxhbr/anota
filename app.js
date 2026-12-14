/* ==========================================================================
   CONFIGURAÇÃO SUPABASE
   ========================================================================== */
const SUPABASE_URL = 'https://wuxbfrieralsyliiptpi.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_efYHIBlj5S8drFrD-xaFlA_exgtylju';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let currentUser = null;
let notebooks = [];
let sections = [];
let pages = [];
let presets = [];
let calloutPresets = [];

let activeNotebookId = null;
let expandedNotebookIds = new Set();
let activeSectionId = null;
let activePageId = null;

// Controle dos Modais
let modalState = null;
let editingStyleId = null;
let editingCalloutId = null;

// Paletas de 12 cores persistentes no Supabase (user_presets)
const DEFAULT_TEXT_COLORS = [
  '#1c1b1f', '#5f6368', '#d32f2f', '#c2185b', '#7b1fa2', '#512da8',
  '#1976d2', '#0288d1', '#00796b', '#2e7d32', '#ed6c02', '#6d4c41'
];
const DEFAULT_HIGHLIGHT_COLORS = [
  '#fef08a', '#fde047', '#bbf7d0', '#a7f3d0', '#bfdbfe', '#bae6fd',
  '#ddd6fe', '#e9d5ff', '#fbcfe8', '#fecdd3', '#fed7aa', '#e2e8f0'
];
let textColorPalette = [...DEFAULT_TEXT_COLORS];
let highlightColorPalette = [...DEFAULT_HIGHLIGHT_COLORS];
let textPaletteRowId = null;
let highlightPaletteRowId = null;
let activePaletteType = null;
let isEditingPalette = false;
let editingSwatchIndex = null;
let activeListColor = '#1976d2';

// Atalhos de Teclado Personalizáveis (persistidos no Supabase)
const DEFAULT_SHORTCUTS = {
  bold: 'Ctrl+B',
  italic: 'Ctrl+I',
  underline: 'Ctrl+U',
  textColor: 'Ctrl+Shift+C',
  highlight: 'Ctrl+Shift+H',
  alignLeft: 'Ctrl+Shift+L',
  alignCenter: 'Ctrl+Shift+E',
  alignRight: 'Ctrl+Shift+R',
  alignJustify: 'Ctrl+Shift+J',
  toggleList: 'Ctrl+Shift+8',
  createAnchor: 'Ctrl+Alt+A',
  insertLink: 'Ctrl+K'
};

const SHORTCUT_LABELS = {
  bold: 'Negrito',
  italic: 'Itálico',
  underline: 'Sublinhado',
  textColor: 'Cor do Texto (Menu Flutuante)',
  highlight: 'Marca-Texto (Menu Flutuante)',
  alignLeft: 'Alinhar à Esquerda',
  alignCenter: 'Centralizar',
  alignRight: 'Alinhar à Direita',
  alignJustify: 'Justificar Texto',
  toggleList: 'Converter em Lista',
  createAnchor: 'Criar Âncora',
  insertLink: 'Inserir / Colar Link'
};

let userShortcuts = { ...DEFAULT_SHORTCUTS };
let shortcutsRowId = null;

// Controle de Âncoras e Histórico de Navegação
let anchorReturnState = null;
let editingLinkElement = null;

// Preservação de Seleção
let savedSelectionRange = null;

// Histórico Undo Passo a Passo
let undoStack = [];
let lastCommittedHtml = '';
let typingUndoTimer = null;
const MAX_UNDO = 60;

let copiedFormat = null;
let activeTable = null;
let activeCell = null;
let selectedCells = new Set();
let isDraggingCells = false;

// Controle de Marcadores de Lista
let activeBulletEl = null;
let selectedBullets = [];

// Controle do Menu Flutuante de Imagem
let activeImageWrapper = null;

// Controle do Menu Flutuante de Destaque (Callout)
let activeCalloutBox = null;

const syncBadge = document.getElementById('sync-badge');
const editorCanvas = document.getElementById('editor-canvas');
const bulletPopover = document.getElementById('bullet-editor-popover');
const floatingImageMenu = document.getElementById('floating-image-menu');
const floatingCalloutMenu = document.getElementById('floating-callout-menu');

function setSyncStatus(status, text) {
  if (!syncBadge) return;
  syncBadge.className = status;
  syncBadge.textContent = text;
  syncBadge.title = text;
}

function showToast(msg, duration = 2600) {
  const toast = document.getElementById('app-toast');
  if (!toast) return;
  toast.textContent = msg;
  toast.style.display = 'block';
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => {
    toast.style.display = 'none';
  }, duration);
}

/* ==========================================================================
   AUTENTICAÇÃO SUPABASE
   ========================================================================== */
async function initAuth() {
  buildTableSizeGrid();
  renderListPresetColors();

  const { data: { session } } = await sb.auth.getSession();
  if (session) {
    currentUser = session.user;
    document.getElementById('login-screen').style.display = 'none';
    await loadAllFromSupabase();
  } else {
    document.getElementById('login-screen').style.display = 'flex';
  }
}

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  const errBox = document.getElementById('login-error');
  errBox.style.display = 'none';

  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) {
    errBox.textContent = 'Erro ao entrar: ' + error.message;
    errBox.style.display = 'block';
  } else {
    currentUser = data.user;
    document.getElementById('login-screen').style.display = 'none';
    await loadAllFromSupabase();
  }
});

document.getElementById('logout-btn')?.addEventListener('click', async () => {
  await sb.auth.signOut();
  location.reload();
});

/* ==========================================================================
   CARREGAMENTO E SINCRONIZAÇÃO COM BANCO DE DADOS
   ========================================================================== */
async function loadAllFromSupabase() {
  setSyncStatus('saving', 'Carregando...');
  const [nbRes, secRes, pageRes, preRes] = await Promise.all([
    sb.from('notebooks').select('*').order('position', { ascending: true }),
    sb.from('sections').select('*').order('position', { ascending: true }),
    sb.from('pages').select('*').order('position', { ascending: true }),
    sb.from('user_presets').select('*')
  ]);

  notebooks = nbRes.data || [];
  sections = secRes.data || [];
  pages = pageRes.data || [];
  const allPresets = preRes.data || [];

  const txtPalRow = allPresets.find(p => p.name === '__SYS_TEXT_PALETTE__');
  if (txtPalRow && Array.isArray(txtPalRow.style_json?.colors)) {
    const saved = txtPalRow.style_json.colors;
    textColorPalette = saved.length >= 12 ? saved.slice(0, 12) : [...saved, ...DEFAULT_TEXT_COLORS.slice(saved.length)];
    textPaletteRowId = txtPalRow.id;
    activeListColor = textColorPalette[0] || '#1976d2';
  }

  const hlPalRow = allPresets.find(p => p.name === '__SYS_HIGHLIGHT_PALETTE__');
  if (hlPalRow && Array.isArray(hlPalRow.style_json?.colors)) {
    const saved = hlPalRow.style_json.colors;
    highlightColorPalette = saved.length >= 12 ? saved.slice(0, 12) : [...saved, ...DEFAULT_HIGHLIGHT_COLORS.slice(saved.length)];
    highlightPaletteRowId = hlPalRow.id;
  }

  const shortcutsRow = allPresets.find(p => p.name === '__SYS_SHORTCUTS__');
  if (shortcutsRow && shortcutsRow.style_json?.shortcuts) {
    userShortcuts = { ...DEFAULT_SHORTCUTS, ...shortcutsRow.style_json.shortcuts };
    shortcutsRowId = shortcutsRow.id;
  }

  presets = allPresets.filter(p => !p.name.startsWith('__SYS_') && !p.name.startsWith('__CALLOUT__'));
  calloutPresets = allPresets.filter(p => p.name.startsWith('__CALLOUT__'));

  if (calloutPresets.length === 0 && currentUser) {
    const defaults = [
      { label: 'Destaque Azul', color: '#e3f2fd', showTitle: false },
      { label: 'Atenção', color: '#fef9c3', showTitle: true },
      { label: 'Importante', color: '#fee2e2', showTitle: true }
    ];
    for (const d of defaults) {
      const { data } = await sb.from('user_presets').insert({
        user_id: currentUser.id,
        name: '__CALLOUT__' + d.label,
        style_json: { color: d.color, showTitle: d.showTitle }
      }).select().single();
      if (data) calloutPresets.push(data);
    }
  }

  activeNotebookId = notebooks[0]?.id || null;
  if (activeNotebookId) expandedNotebookIds.add(activeNotebookId);

  const firstSec = sections.find(s => s.notebook_id === activeNotebookId);
  activeSectionId = firstSec?.id || null;
  const firstPage = pages.find(p => p.section_id === activeSectionId);
  activePageId = firstPage?.id || null;

  buildTableSizeGrid();
  renderListPresetColors();
  renderStylesList();
  renderCalloutsList();
  renderAllNav();
  setSyncStatus('', 'Sincronizado');
}

function getCleanEditorHtmlSnapshot() {
  const clone = editorCanvas.cloneNode(true);
  clone.querySelectorAll('.ctrl-multi-selected').forEach(el => el.classList.remove('ctrl-multi-selected'));
  clone.querySelectorAll('.cell-selected').forEach(el => el.classList.remove('cell-selected'));
  clone.querySelectorAll('.bullet-selected').forEach(el => el.classList.remove('bullet-selected'));
  clone.querySelectorAll('.selected').forEach(el => el.classList.remove('selected'));
  clone.querySelectorAll('.anchor-flash, .index-flash').forEach(el => el.classList.remove('anchor-flash', 'index-flash'));
  clone.querySelectorAll('.col-resizer, .row-resizer, .table-corner-resizer, .callout-handle').forEach(el => el.remove());
  return clone.innerHTML;
}

async function saveCurrentPageToSupabase() {
  const page = pages.find(p => p.id === activePageId);
  if (!page) return;
  setSyncStatus('saving', 'Salvando...');

  page.title = document.getElementById('page-title-input').value;
  page.content = getCleanEditorHtmlSnapshot();

  const { error } = await sb.from('pages')
    .update({ title: page.title, content: page.content, updated_at: new Date().toISOString() })
    .eq('id', page.id);

  if (error) {
    console.error(error);
    setSyncStatus('error', 'Erro ao salvar');
  } else {
    setSyncStatus('', 'Sincronizado');
    renderPagesList();
  }
}

/* ==========================================================================
   SISTEMA UNDO (CTRL+Z) PASSO A PASSO
   ========================================================================== */
function initUndoHistory() {
  const initial = getCleanEditorHtmlSnapshot();
  undoStack = [initial];
  lastCommittedHtml = initial;
}

function commitTypingSnapshot() {
  const current = getCleanEditorHtmlSnapshot();
  if (current !== lastCommittedHtml) {
    undoStack.push(current);
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    lastCommittedHtml = current;
  }
}

function pushUndoState() {
  clearTimeout(typingUndoTimer);
  commitTypingSnapshot();
}

function recordPostActionState() {
  const current = getCleanEditorHtmlSnapshot();
  if (undoStack.length === 0 || undoStack[undoStack.length - 1] !== current) {
    undoStack.push(current);
    if (undoStack.length > MAX_UNDO) undoStack.shift();
  }
  lastCommittedHtml = current;
  refreshFloatingIndexIfOpen();
}

function performUndo() {
  clearTimeout(typingUndoTimer);
  const current = getCleanEditorHtmlSnapshot();

  if (undoStack.length > 0 && current !== undoStack[undoStack.length - 1]) {
    const targetHtml = undoStack[undoStack.length - 1];
    editorCanvas.innerHTML = targetHtml;
    lastCommittedHtml = targetHtml;
    rebindDynamicElements();
    refreshFloatingIndexIfOpen();
    scheduleAutoSave();
    return;
  }

  if (undoStack.length > 1) {
    undoStack.pop();
    const targetHtml = undoStack[undoStack.length - 1];
    editorCanvas.innerHTML = targetHtml;
    lastCommittedHtml = targetHtml;
    rebindDynamicElements();
    refreshFloatingIndexIfOpen();
    scheduleAutoSave();
  }
}

/* ==========================================================================
   MODAL CENTRALIZADO: CRIAR CADERNO E EDITAR / EXCLUIR ITENS
   ========================================================================== */
const itemModal = document.getElementById('item-modal');
const itemModalTitle = document.getElementById('item-modal-title');
const itemModalNameInput = document.getElementById('item-modal-name');
const itemModalColorGroup = document.getElementById('item-modal-color-group');
const itemModalColorInput = document.getElementById('item-modal-color');
const itemModalDeleteBtn = document.getElementById('item-modal-delete-btn');

const confirmDeleteModal = document.getElementById('confirm-delete-modal');
const confirmDeleteMsg = document.getElementById('confirm-delete-msg');

function openCreateNotebookModal() {
  modalState = { mode: 'create-notebook', type: 'notebook' };
  itemModalTitle.textContent = 'Novo Caderno';
  itemModalNameInput.value = '';
  itemModalColorGroup.style.display = 'flex';
  itemModalDeleteBtn.style.display = 'none';
  const defaultColor = '#1976d2';
  itemModalColorInput.value = defaultColor;
  updateSelectedSwatch(defaultColor);

  itemModal.classList.add('open');
  itemModalNameInput.focus();
}

function openEditModal(type, id) {
  modalState = { mode: 'edit', type, id };
  itemModalDeleteBtn.style.display = 'inline-block';

  if (type === 'notebook') {
    const nb = notebooks.find(n => n.id === id);
    if (!nb) return;
    itemModalTitle.textContent = 'Editar Caderno';
    itemModalNameInput.value = nb.name;
    itemModalColorGroup.style.display = 'flex';
    const currentColor = nb.color || '#1976d2';
    itemModalColorInput.value = currentColor;
    updateSelectedSwatch(currentColor);
  } else if (type === 'section') {
    const sec = sections.find(s => s.id === id);
    if (!sec) return;
    itemModalTitle.textContent = 'Editar Seção';
    itemModalNameInput.value = sec.name;
    itemModalColorGroup.style.display = 'none';
  } else if (type === 'page') {
    const pg = pages.find(p => p.id === id);
    if (!pg) return;
    const lvl = getPageSublevel(pg);
    itemModalTitle.textContent = lvl === 2 ? 'Editar Subpágina (Nível 2)' : (lvl === 1 ? 'Editar Subpágina' : 'Editar Página');
    itemModalNameInput.value = pg.title;
    itemModalColorGroup.style.display = 'none';
  }

  itemModal.classList.add('open');
  itemModalNameInput.focus();
  itemModalNameInput.select();
}

function closeItemModal() {
  itemModal.classList.remove('open');
  modalState = null;
}

function updateSelectedSwatch(hex) {
  document.querySelectorAll('#notebook-color-swatches .swatch-btn').forEach(btn => {
    btn.classList.toggle('selected', btn.dataset.color.toLowerCase() === hex.toLowerCase());
  });
}

document.querySelectorAll('#notebook-color-swatches .swatch-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const color = btn.dataset.color;
    itemModalColorInput.value = color;
    updateSelectedSwatch(color);
  });
});

itemModalColorInput?.addEventListener('input', (e) => updateSelectedSwatch(e.target.value));
document.getElementById('item-modal-cancel-btn')?.addEventListener('click', closeItemModal);
document.getElementById('add-notebook-btn')?.addEventListener('click', openCreateNotebookModal);

document.getElementById('item-modal-save-btn')?.addEventListener('click', async () => {
  if (!modalState) return;
  const nameVal = itemModalNameInput.value.trim();
  if (!nameVal) return;

  setSyncStatus('saving', 'Salvando...');

  if (modalState.mode === 'create-notebook') {
    const chosenColor = itemModalColorInput.value;
    const { data: nb, error } = await sb.from('notebooks').insert({
      user_id: currentUser.id,
      name: nameVal,
      color: chosenColor,
      position: notebooks.length
    }).select().single();

    if (!error && nb) {
      notebooks.push(nb);
      expandedNotebookIds.add(nb.id);
      activeNotebookId = nb.id;
      activeSectionId = null;
      activePageId = null;
      renderAllNav();
    }
  } else if (modalState.mode === 'edit') {
    const { type, id } = modalState;
    if (type === 'notebook') {
      const nb = notebooks.find(n => n.id === id);
      if (nb) {
        nb.name = nameVal;
        nb.color = itemModalColorInput.value;
        renderAllNav();
        await sb.from('notebooks').update({ name: nb.name, color: nb.color }).eq('id', nb.id);
      }
    } else if (type === 'section') {
      const sec = sections.find(s => s.id === id);
      if (sec) {
        sec.name = nameVal;
        renderNotebooksTree();
        await sb.from('sections').update({ name: sec.name }).eq('id', sec.id);
      }
    } else if (type === 'page') {
      const pg = pages.find(p => p.id === id);
      if (pg) {
        pg.title = nameVal;
        if (pg.id === activePageId) {
          document.getElementById('page-title-input').value = pg.title;
        }
        renderPagesList();
        await sb.from('pages').update({ title: pg.title }).eq('id', pg.id);
      }
    }
  }

  setSyncStatus('', 'Sincronizado');
  closeItemModal();
});

itemModalDeleteBtn?.addEventListener('click', () => {
  if (!modalState || modalState.mode !== 'edit') return;
  const { type, id } = modalState;

  if (type === 'notebook') {
    const nb = notebooks.find(n => n.id === id);
    confirmDeleteMsg.textContent = `Deseja realmente excluir o caderno "${nb?.name}" e todo o seu conteúdo?`;
  } else if (type === 'section') {
    const sec = sections.find(s => s.id === id);
    confirmDeleteMsg.textContent = `Deseja realmente excluir a seção "${sec?.name}" e todas as suas páginas?`;
  } else if (type === 'page') {
    const pg = pages.find(p => p.id === id);
    confirmDeleteMsg.textContent = `Deseja realmente excluir "${pg?.title}"?`;
  }

  confirmDeleteModal.classList.add('open');
});

document.getElementById('confirm-del-cancel-btn')?.addEventListener('click', () => {
  confirmDeleteModal.classList.remove('open');
});

document.getElementById('confirm-del-ok-btn')?.addEventListener('click', async () => {
  if (!modalState || modalState.mode !== 'edit') return;
  const { type, id } = modalState;
  setSyncStatus('saving', 'Excluindo...');

  if (type === 'notebook') {
    await sb.from('notebooks').delete().eq('id', id);
    notebooks = notebooks.filter(n => n.id !== id);
    const removedSecIds = sections.filter(s => s.notebook_id === id).map(s => s.id);
    sections = sections.filter(s => s.notebook_id !== id);
    pages = pages.filter(p => !removedSecIds.includes(p.section_id));
    expandedNotebookIds.delete(id);

    if (activeNotebookId === id) {
      activeNotebookId = notebooks[0]?.id || null;
      if (activeNotebookId) expandedNotebookIds.add(activeNotebookId);
      activeSectionId = sections.find(s => s.notebook_id === activeNotebookId)?.id || null;
      activePageId = pages.find(p => p.section_id === activeSectionId)?.id || null;
    }
    renderAllNav();
  } else if (type === 'section') {
    const sec = sections.find(s => s.id === id);
    await sb.from('sections').delete().eq('id', id);
    sections = sections.filter(s => s.id !== id);
    pages = pages.filter(p => p.section_id !== id);
    if (activeSectionId === id) {
      const rem = sections.filter(s => s.notebook_id === sec?.notebook_id);
      activeSectionId = rem[0]?.id || null;
      activePageId = pages.find(p => p.section_id === activeSectionId)?.id || null;
    }
    renderAllNav();
  } else if (type === 'page') {
    const pg = pages.find(p => p.id === id);
    await sb.from('pages').delete().eq('id', id);
    pages = pages.filter(p => p.id !== id);
    if (activePageId === id) {
      const rem = pages.filter(p => p.section_id === pg?.section_id);
      activePageId = rem[0]?.id || null;
    }
    renderPagesList();
    loadActivePageIntoEditor();
  }

  setSyncStatus('', 'Sincronizado');
  confirmDeleteModal.classList.remove('open');
  closeItemModal();
});

/* ==========================================================================
   ÁRVORE DE CADERNOS + SEÇÕES EXPANSÍVEIS (SEM ÍCONES NAS SEÇÕES)
   ========================================================================== */
function renderAllNav() {
  renderNotebooksTree();
  renderPagesList();
  loadActivePageIntoEditor();
}

function renderNotebooksTree() {
  const tree = document.getElementById('notebooks-tree-list');
  tree.innerHTML = '';

  notebooks.forEach((nb, nbIdx) => {
    const isExpanded = expandedNotebookIds.has(nb.id);
    const isNbActive = nb.id === activeNotebookId;
    const nbColor = nb.color || '#1976d2';

    const groupLi = document.createElement('li');
    groupLi.className = 'notebook-group';

    const nbRow = document.createElement('div');
    nbRow.className = 'tree-item notebook-row' + (isExpanded ? ' expanded' : '') + (isNbActive ? ' active' : '');
    nbRow.draggable = true;
    nbRow.style.borderLeft = `4px solid ${nbColor}`;

    nbRow.innerHTML = `
      <span class="nb-caret">${isExpanded ? '▼' : '▶'}</span>
      <span class="item-title">${escapeHtml(nb.name)}</span>
      <div class="item-actions">
        <button class="mini-icon-btn add-sec-btn" title="Nova Seção">+</button>
        <button class="mini-icon-btn edit-btn" title="Editar Caderno">✎</button>
      </div>
    `;

    nbRow.addEventListener('click', (e) => {
      if (e.target.closest('.item-actions')) return;
      if (expandedNotebookIds.has(nb.id) && activeNotebookId === nb.id) {
        expandedNotebookIds.delete(nb.id);
      } else {
        expandedNotebookIds.add(nb.id);
        activeNotebookId = nb.id;
        const nbSecs = sections.filter(s => s.notebook_id === nb.id);
        if (!nbSecs.some(s => s.id === activeSectionId)) {
          activeSectionId = nbSecs[0]?.id || null;
          activePageId = pages.find(p => p.section_id === activeSectionId)?.id || null;
        }
      }
      renderAllNav();
    });

    nbRow.querySelector('.add-sec-btn').addEventListener('click', async (e) => {
      e.stopPropagation();
      const name = prompt(`Nova seção em "${nb.name}":`, 'Nova Seção');
      if (!name || !name.trim()) return;

      const nbSecs = sections.filter(s => s.notebook_id === nb.id);
      const { data: sec } = await sb.from('sections').insert({
        user_id: currentUser.id, notebook_id: nb.id, name: name.trim(), position: nbSecs.length
      }).select().single();
      sections.push(sec);

      expandedNotebookIds.add(nb.id);
      activeNotebookId = nb.id;
      activeSectionId = sec.id;
      activePageId = null;
      renderAllNav();
    });

    nbRow.querySelector('.edit-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      openEditModal('notebook', nb.id);
    });

    setupVerticalDragDrop(nbRow, nbIdx, notebooks, async () => {
      renderNotebooksTree();
      await Promise.all(notebooks.map((item, i) =>
        sb.from('notebooks').update({ position: i }).eq('id', item.id)
      ));
    });

    groupLi.appendChild(nbRow);

    if (isExpanded) {
      const secUl = document.createElement('ul');
      secUl.className = 'nested-sections-list';
      secUl.style.borderLeftColor = nbColor;

      const nbSections = sections.filter(s => s.notebook_id === nb.id);
      if (nbSections.length === 0) {
        const emptyLi = document.createElement('li');
        emptyLi.className = 'empty-sections-hint';
        emptyLi.textContent = 'Clique em + no caderno para criar uma seção';
        secUl.appendChild(emptyLi);
      } else {
        nbSections.forEach((sec, secIdx) => {
          const secLi = document.createElement('li');
          const isSecActive = sec.id === activeSectionId;
          secLi.className = 'tree-item section-row' + (isSecActive ? ' active' : '');
          secLi.draggable = true;
          if (isSecActive) secLi.style.borderColor = nbColor;

          secLi.innerHTML = `
            <span class="item-title">${escapeHtml(sec.name)}</span>
            <div class="item-actions">
              <button class="mini-icon-btn edit-btn" title="Editar Seção">✎</button>
            </div>
          `;

          secLi.addEventListener('click', (e) => {
            if (e.target.closest('.item-actions')) return;
            activeNotebookId = nb.id;
            activeSectionId = sec.id;
            activePageId = pages.find(p => p.section_id === sec.id)?.id || null;
            renderNotebooksTree();
            renderPagesList();
            loadActivePageIntoEditor();
          });

          secLi.querySelector('.edit-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            openEditModal('section', sec.id);
          });

          setupVerticalDragDrop(secLi, secIdx, nbSections, async () => {
            nbSections.forEach((s, i) => s.position = i);
            sections.sort((a, b) => a.position - b.position);
            renderNotebooksTree();
            await Promise.all(nbSections.map((item, i) =>
              sb.from('sections').update({ position: i }).eq('id', item.id)
            ));
          });

          secUl.appendChild(secLi);
        });
      }
      groupLi.appendChild(secUl);
    }

    tree.appendChild(groupLi);
  });
}

function getPageSublevel(page) {
  if (typeof page.sublevel === 'number' && !isNaN(page.sublevel)) {
    return Math.max(0, Math.min(2, page.sublevel));
  }
  return page.is_subpage ? 1 : 0;
}

async function persistPageHierarchy(page) {
  const lvl = getPageSublevel(page);
  page.sublevel = lvl;
  page.is_subpage = lvl > 0;

  const { error } = await sb.from('pages')
    .update({ is_subpage: page.is_subpage, sublevel: lvl })
    .eq('id', page.id);

  if (error) {
    await sb.from('pages')
      .update({ is_subpage: page.is_subpage })
      .eq('id', page.id);
  }
}

function renderPagesList() {
  const list = document.getElementById('pages-list');
  list.innerHTML = '';
  if (!activeSectionId) return;

  const activeNb = notebooks.find(n => n.id === activeNotebookId);
  const accentColor = activeNb?.color || '#1976d2';

  const secPages = pages.filter(p => p.section_id === activeSectionId);
  secPages.forEach((page, idx) => {
    const lvl = getPageSublevel(page);
    const levelClass = lvl === 2 ? 'subpage-item-lvl2' : (lvl === 1 ? 'subpage-item' : 'page-item');

    const li = document.createElement('li');
    li.className = 'tree-item ' + levelClass + (page.id === activePageId ? ' active' : '');
    li.draggable = true;

    if (lvl === 0) li.style.borderLeftColor = accentColor;
    if (page.id === activePageId) li.style.borderColor = accentColor;

    li.innerHTML = `
      <span class="item-title">${escapeHtml(page.title || 'Sem título')}</span>
      <div class="item-actions">
        ${lvl > 0 ? '<button class="mini-icon-btn promote-btn" title="Recuar nível (←)">←</button>' : ''}
        ${lvl < 2 ? '<button class="mini-icon-btn demote-btn" title="Avançar subnível (→)">→</button>' : ''}
        <button class="mini-icon-btn edit-btn" title="Editar Página">✎</button>
      </div>
    `;

    li.addEventListener('click', (e) => {
      if (e.target.closest('.item-actions')) return;
      activePageId = page.id;
      renderPagesList();
      loadActivePageIntoEditor();
    });

    li.querySelector('.promote-btn')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      const currentLvl = getPageSublevel(page);
      if (currentLvl > 0) {
        page.sublevel = currentLvl - 1;
        page.is_subpage = page.sublevel > 0;
        renderPagesList();
        await persistPageHierarchy(page);
      }
    });

    li.querySelector('.demote-btn')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      const currentLvl = getPageSublevel(page);
      if (currentLvl < 2) {
        page.sublevel = currentLvl + 1;
        page.is_subpage = true;
        renderPagesList();
        await persistPageHierarchy(page);
      }
    });

    li.querySelector('.edit-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      openEditModal('page', page.id);
    });

    let dragStartX = 0;
    li.addEventListener('dragstart', (e) => {
      dragStartX = e.clientX;
      e.dataTransfer.setData('text/plain', idx.toString());
    });
    li.addEventListener('dragover', (e) => { e.preventDefault(); li.classList.add('drag-over'); });
    li.addEventListener('dragleave', () => li.classList.remove('drag-over'));
    li.addEventListener('drop', async (e) => {
      e.preventDefault();
      li.classList.remove('drag-over');
      const fromIdx = parseInt(e.dataTransfer.getData('text/plain'), 10);
      const deltaX = e.clientX - dragStartX;

      if (!isNaN(fromIdx)) {
        const movedItem = secPages.splice(fromIdx, 1)[0];
        let curLvl = getPageSublevel(movedItem);

        if (deltaX > 25) curLvl = Math.min(2, curLvl + 1);
        else if (deltaX < -25) curLvl = Math.max(0, curLvl - 1);

        movedItem.sublevel = curLvl;
        movedItem.is_subpage = curLvl > 0;

        secPages.splice(idx, 0, movedItem);
        secPages.forEach((p, i) => p.position = i);
        pages.sort((a, b) => a.position - b.position);
        renderPagesList();

        await Promise.all(secPages.map(async (p, i) => {
          const pLvl = getPageSublevel(p);
          const { error } = await sb.from('pages')
            .update({ position: i, is_subpage: pLvl > 0, sublevel: pLvl })
            .eq('id', p.id);
          if (error) {
            await sb.from('pages')
              .update({ position: i, is_subpage: pLvl > 0 })
              .eq('id', p.id);
          }
        }));
      }
    });

    list.appendChild(li);
  });
}

function setupVerticalDragDrop(element, index, arrayRef, onComplete) {
  element.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', index.toString()));
  element.addEventListener('dragover', (e) => { e.preventDefault(); element.classList.add('drag-over'); });
  element.addEventListener('dragleave', () => element.classList.remove('drag-over'));
  element.addEventListener('drop', (e) => {
    e.preventDefault();
    element.classList.remove('drag-over');
    const fromIdx = parseInt(e.dataTransfer.getData('text/plain'), 10);
    if (!isNaN(fromIdx) && fromIdx !== index) {
      const [moved] = arrayRef.splice(fromIdx, 1);
      arrayRef.splice(index, 0, moved);
      onComplete();
    }
  });
}

function loadActivePageIntoEditor() {
  const page = pages.find(p => p.id === activePageId);
  const titleInput = document.getElementById('page-title-input');
  if (!page) {
    titleInput.value = '';
    titleInput.placeholder = activeSectionId ? 'Crie uma página na coluna ao lado...' : 'Crie ou selecione uma seção...';
    editorCanvas.innerHTML = '';
    initUndoHistory();
    refreshFloatingIndexIfOpen();
    return;
  }
  titleInput.placeholder = 'Título da Página...';
  titleInput.value = page.title;
  editorCanvas.innerHTML = page.content || '<p><br></p>';
  rebindDynamicElements();
  initUndoHistory();
  refreshFloatingIndexIfOpen();
}

document.getElementById('add-page-btn')?.addEventListener('click', async () => {
  if (!activeSectionId) {
    alert('Selecione ou crie uma seção dentro de um caderno primeiro.');
    return;
  }
  const count = pages.filter(p => p.section_id === activeSectionId).length;
  let { data: pg, error } = await sb.from('pages').insert({
    user_id: currentUser.id, section_id: activeSectionId, title: 'Nova Página', content: '<p><br></p>', is_subpage: false, sublevel: 0, position: count
  }).select().single();

  if (error) {
    const fallback = await sb.from('pages').insert({
      user_id: currentUser.id, section_id: activeSectionId, title: 'Nova Página', content: '<p><br></p>', is_subpage: false, position: count
    }).select().single();
    pg = fallback.data;
  }

  if (pg) {
    pg.sublevel = 0;
    pages.push(pg);
    activePageId = pg.id;
    renderPagesList();
    loadActivePageIntoEditor();
    document.getElementById('page-title-input').focus();
  }
});

document.getElementById('toggle-sidebar-btn')?.addEventListener('click', () => {
  document.getElementById('sidebar').classList.toggle('collapsed');
});

/* ==========================================================================
   PALETA DE 12 CORES (TEXTO, MARCA-TEXTO E SINCRONIZAÇÃO COM LISTA)
   ========================================================================== */
const colorPalettePopover = document.getElementById('color-palette-popover');
const palettePopoverTitle = document.getElementById('palette-popover-title');
const paletteSwatchesGrid = document.getElementById('palette-swatches-grid');
const paletteActionsRow = document.getElementById('palette-actions-row');
const paletteEditHint = document.getElementById('palette-edit-hint');
const hiddenPaletteColorInput = document.getElementById('hidden-palette-color-input');

function closeAllPopovers() {
  document.querySelectorAll('.custom-popover').forEach(p => p.style.display = 'none');
}

function positionPopoverBelow(popoverEl, anchorBtn) {
  if (!popoverEl || !anchorBtn) return;
  closeAllPopovers();
  const rect = anchorBtn.getBoundingClientRect();
  popoverEl.style.display = 'flex';

  const popW = popoverEl.offsetWidth || 230;
  const popH = popoverEl.offsetHeight || 160;
  const margin = 10;

  let topPos = rect.bottom + 6;
  if (topPos + popH > window.innerHeight - margin) {
    topPos = Math.max(52, rect.top - popH - 6);
  }

  let leftPos = rect.left;
  if (leftPos + popW > window.innerWidth - margin) {
    leftPos = window.innerWidth - popW - margin;
  }
  leftPos = Math.max(margin, leftPos);

  popoverEl.style.top = topPos + 'px';
  popoverEl.style.left = leftPos + 'px';
}

function positionPopoverNearSelection(popoverEl) {
  if (!popoverEl) return;
  closeAllPopovers();
  const sel = window.getSelection();
  let rect = null;
  if (sel && sel.rangeCount > 0 && editorCanvas.contains(sel.anchorNode)) {
    rect = sel.getRangeAt(0).getBoundingClientRect();
  }
  if (!rect || (rect.width === 0 && rect.height === 0)) {
    const anchorBtn = activePaletteType === 'text'
      ? document.getElementById('text-color-menu-btn')
      : document.getElementById('highlight-color-menu-btn');
    if (anchorBtn) return positionPopoverBelow(popoverEl, anchorBtn);
  }
  popoverEl.style.display = 'flex';
  const popW = popoverEl.offsetWidth || 230;
  const popH = popoverEl.offsetHeight || 160;
  const margin = 12;

  let topPos = rect.bottom + 8;
  if (topPos + popH > window.innerHeight - margin) {
    topPos = Math.max(52, rect.top - popH - 8);
  }

  let leftPos = rect.left;
  if (leftPos + popW > window.innerWidth - margin) {
    leftPos = window.innerWidth - popW - margin;
  }
  leftPos = Math.max(margin, leftPos);

  popoverEl.style.top = topPos + 'px';
  popoverEl.style.left = leftPos + 'px';
}

function openColorPalettePopover(type, anchorBtn = null) {
  saveCurrentSelection();
  activePaletteType = type;
  isEditingPalette = false;
  paletteEditHint.style.display = 'none';
  document.getElementById('toggle-edit-palette-btn').textContent = '✎ Editar';

  if (type === 'text') {
    palettePopoverTitle.textContent = 'Cor do Texto';
    paletteActionsRow.style.display = 'block';
    document.getElementById('remove-highlight-btn').textContent = '✕ Cor padrão do texto';
  } else {
    palettePopoverTitle.textContent = 'Marca-Texto';
    paletteActionsRow.style.display = 'block';
    document.getElementById('remove-highlight-btn').textContent = '✕ Sem destaque';
  }

  renderPaletteSwatches();
  if (anchorBtn) {
    positionPopoverBelow(colorPalettePopover, anchorBtn);
  } else {
    positionPopoverNearSelection(colorPalettePopover);
  }
}

function renderPaletteSwatches() {
  paletteSwatchesGrid.innerHTML = '';
  const colors = activePaletteType === 'text' ? textColorPalette : highlightColorPalette;

  colors.forEach((hex, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'palette-color-btn' + (isEditingPalette ? ' editing-mode' : '');
    btn.style.backgroundColor = hex;
    btn.title = isEditingPalette ? 'Clique para alterar esta cor' : hex;

    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (isEditingPalette) {
        editingSwatchIndex = idx;
        hiddenPaletteColorInput.value = hex;
        hiddenPaletteColorInput.click();
      } else {
        restoreSavedSelection();
        if (activePaletteType === 'text') {
          document.getElementById('text-color-indicator').style.borderBottomColor = hex;
          document.getElementById('ft-text-color-indicator').style.borderBottomColor = hex;
          applyFormatting(el => el.style.color = hex);
        } else {
          document.getElementById('highlight-bar-indicator').setAttribute('fill', hex);
          document.getElementById('ft-highlight-bar-indicator').setAttribute('fill', hex);
          applyFormatting(el => el.style.backgroundColor = hex);
        }
        colorPalettePopover.style.display = 'none';
      }
    });

    paletteSwatchesGrid.appendChild(btn);
  });
}

document.getElementById('toggle-edit-palette-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  isEditingPalette = !isEditingPalette;
  paletteEditHint.style.display = isEditingPalette ? 'block' : 'none';
  e.target.textContent = isEditingPalette ? '✔ Concluir' : '✎ Editar';
  renderPaletteSwatches();
});

hiddenPaletteColorInput?.addEventListener('input', async (e) => {
  if (editingSwatchIndex === null || !activePaletteType) return;
  const newColor = e.target.value;
  if (activePaletteType === 'text') {
    textColorPalette[editingSwatchIndex] = newColor;
    renderListPresetColors();
  } else {
    highlightColorPalette[editingSwatchIndex] = newColor;
  }
  renderPaletteSwatches();
  await persistColorPaletteToSupabase(activePaletteType);
});

async function persistColorPaletteToSupabase(type) {
  setSyncStatus('saving', 'Salvando cores...');
  const sysName = type === 'text' ? '__SYS_TEXT_PALETTE__' : '__SYS_HIGHLIGHT_PALETTE__';
  const colorsArr = type === 'text' ? textColorPalette : highlightColorPalette;
  const existingId = type === 'text' ? textPaletteRowId : highlightPaletteRowId;

  if (existingId) {
    await sb.from('user_presets').update({ style_json: { colors: colorsArr } }).eq('id', existingId);
  } else {
    const { data } = await sb.from('user_presets').insert({
      user_id: currentUser.id, name: sysName, style_json: { colors: colorsArr }
    }).select().single();
    if (data) {
      if (type === 'text') textPaletteRowId = data.id;
      else highlightPaletteRowId = data.id;
    }
  }
  setSyncStatus('', 'Sincronizado');
}

document.getElementById('remove-highlight-btn')?.addEventListener('mousedown', (e) => {
  e.preventDefault();
  e.stopPropagation();
});

document.getElementById('remove-highlight-btn')?.addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  restoreSavedSelection();
  pushUndoState();

  const isTextMode = activePaletteType === 'text';

  if (selectedCells.size > 0) {
    selectedCells.forEach(cell => {
      if (isTextMode) cell.style.color = '';
      else cell.style.backgroundColor = '';
      cell.querySelectorAll('*').forEach(child => {
        if (!child.classList.contains('col-resizer') &&
            !child.classList.contains('row-resizer') &&
            !child.classList.contains('table-corner-resizer')) {
          if (isTextMode) child.style.color = '';
          else child.style.backgroundColor = '';
        }
      });
    });
  } else {
    const sel = window.getSelection();
    const multiSpans = editorCanvas.querySelectorAll('.ctrl-multi-selected');

    if (multiSpans.length > 0) {
      multiSpans.forEach(el => {
        if (isTextMode) el.style.color = '';
        else el.style.backgroundColor = '';
        el.querySelectorAll('*').forEach(child => {
          if (isTextMode) child.style.color = '';
          else child.style.backgroundColor = '';
        });
      });
    } else if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
      if (isTextMode) {
        applyFormatting(el => el.style.color = '#1c1b1f');
      } else {
        document.execCommand('styleWithCSS', false, true);
        document.execCommand('hiliteColor', false, 'rgba(0, 0, 0, 0)');
        document.execCommand('backColor', false, 'rgba(0, 0, 0, 0)');

        const range = sel.getRangeAt(0);
        let container = range.commonAncestorContainer;
        if (container.nodeType === 3) container = container.parentElement;

        if (container && editorCanvas.contains(container)) {
          if (container.tagName === 'SPAN' && container.textContent.trim() === sel.toString().trim()) {
            container.style.backgroundColor = '';
          }
          container.querySelectorAll('*').forEach(el => {
            if (sel.containsNode(el, true)) el.style.backgroundColor = '';
          });
        }
      }
    }
  }

  colorPalettePopover.style.display = 'none';
  recordPostActionState();
  scheduleAutoSave();
});

['text-color-menu-btn', 'ft-text-color-btn'].forEach(id => {
  document.getElementById(id)?.addEventListener('click', (e) => {
    e.stopPropagation();
    openColorPalettePopover('text', e.currentTarget);
  });
});

['highlight-color-menu-btn', 'ft-highlight-btn'].forEach(id => {
  document.getElementById(id)?.addEventListener('click', (e) => {
    e.stopPropagation();
    openColorPalettePopover('highlight', e.currentTarget);
  });
});

/* ==========================================================================
   ÍNDICE HIERÁRQUICO DA PÁGINA (TÍTULO, CAPÍTULO, SEÇÃO, SUBTÍTULO)
   ========================================================================== */
const indexAssignPopover = document.getElementById('index-assign-popover');
const floatingIndexPopup = document.getElementById('floating-index-popup');
const floatingIndexList = document.getElementById('floating-index-list');

const INDEX_LEVEL_META = {
  title: { icon: '📌', label: 'Título', indent: 0, weight: '700', size: '13.5px' },
  chapter: { icon: '📘', label: 'Capítulo', indent: 12, weight: '600', size: '13px' },
  section: { icon: '📂', label: 'Seção', indent: 24, weight: '500', size: '12.5px' },
  subtitle: { icon: '▫️', label: 'Subtítulo', indent: 36, weight: '400', size: '12px' }
};

document.getElementById('index-menu-btn')?.addEventListener('mousedown', (e) => {
  e.preventDefault();
  saveCurrentSelection();
});

document.getElementById('index-menu-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  positionPopoverBelow(indexAssignPopover, e.currentTarget);
});

document.getElementById('close-index-assign-popover')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (indexAssignPopover) indexAssignPopover.style.display = 'none';
});

function assignIndexLevelToSelection(level) {
  restoreSavedSelection();
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !editorCanvas.contains(sel.anchorNode)) {
    showToast('Selecione um trecho ou posicione o cursor no parágrafo.');
    return;
  }

  pushUndoState();

  if (!sel.isCollapsed) {
    const range = sel.getRangeAt(0);
    const span = document.createElement('span');
    span.className = 'editor-index-entry';
    span.dataset.indexLevel = level;
    span.id = 'idx_' + Date.now() + '_' + Math.floor(Math.random() * 1000);

    try {
      range.surroundContents(span);
    } catch (_) {
      const frag = range.extractContents();
      span.appendChild(frag);
      range.insertNode(span);
    }

    sel.removeAllRanges();
    const afterRange = document.createRange();
    afterRange.selectNodeContents(span);
    afterRange.collapse(false);
    sel.addRange(afterRange);
  } else {
    const block = getClosestBlock(sel.anchorNode);
    if (!block || block === editorCanvas) {
      showToast('Posicione o cursor sobre um texto válido.');
      return;
    }
    if (!block.id) {
      block.id = 'idx_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    }
    block.classList.add('editor-index-entry');
    block.dataset.indexLevel = level;
  }

  if (indexAssignPopover) indexAssignPopover.style.display = 'none';
  recordPostActionState();
  scheduleAutoSave();
  showToast(`Adicionado ao índice como ${INDEX_LEVEL_META[level]?.label || level}.`);
}

function removeIndexLevelFromSelection() {
  restoreSavedSelection();
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !editorCanvas.contains(sel.anchorNode)) {
    showToast('Posicione o cursor no item marcado no índice.');
    return;
  }

  const anchorEl = sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode;
  const markedEl = anchorEl?.closest('.editor-index-entry, [data-index-level]');

  if (!markedEl || !editorCanvas.contains(markedEl)) {
    showToast('Nenhum marcador de índice encontrado na posição do cursor.');
    return;
  }

  pushUndoState();

  if (markedEl.tagName === 'SPAN' && markedEl.classList.contains('editor-index-entry')) {
    const parent = markedEl.parentNode;
    while (markedEl.firstChild) {
      parent.insertBefore(markedEl.firstChild, markedEl);
    }
    markedEl.remove();
  } else {
    markedEl.classList.remove('editor-index-entry');
    delete markedEl.dataset.indexLevel;
  }

  if (indexAssignPopover) indexAssignPopover.style.display = 'none';
  recordPostActionState();
  scheduleAutoSave();
  showToast('Removido do índice.');
}

document.querySelectorAll('.index-level-choice').forEach(btn => {
  btn.addEventListener('mousedown', (e) => e.preventDefault());
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const level = btn.dataset.idxLevel;
    if (level) assignIndexLevelToSelection(level);
  });
});

document.getElementById('remove-index-mark-btn')?.addEventListener('mousedown', (e) => e.preventDefault());
document.getElementById('remove-index-mark-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  removeIndexLevelFromSelection();
});

function renderFloatingIndexList() {
  if (!floatingIndexList) return;
  floatingIndexList.innerHTML = '';

  const entries = Array.from(editorCanvas.querySelectorAll('.editor-index-entry, [data-index-level]'));
  if (entries.length === 0) {
    floatingIndexList.innerHTML = '<div class="empty-popover-msg">Nenhum item no índice desta página.<br>Selecione um texto e clique no botão de Índice na barra superior.</div>';
    return;
  }

  entries.forEach((el, idx) => {
    if (!el.id) {
      el.id = 'idx_' + Date.now() + '_' + idx;
    }
    const level = el.dataset.indexLevel || 'section';
    const meta = INDEX_LEVEL_META[level] || INDEX_LEVEL_META.section;
    const rawText = (el.textContent || '').replace(/\u200B/g, '').trim() || '(Sem texto)';

    const row = document.createElement('div');
    row.className = 'popover-item-row';
    row.style.paddingLeft = (8 + meta.indent) + 'px';
    row.style.fontWeight = meta.weight;
    row.style.fontSize = meta.size;

    const labelSpan = document.createElement('span');
    labelSpan.className = 'popover-item-preview';
    labelSpan.textContent = `${meta.icon} ${rawText}`;
    labelSpan.title = rawText;

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-delete-x';
    delBtn.title = 'Remover do índice';
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      pushUndoState();
      if (el.tagName === 'SPAN' && el.classList.contains('editor-index-entry')) {
        const parent = el.parentNode;
        while (el.firstChild) {
          parent.insertBefore(el.firstChild, el);
        }
        el.remove();
      } else {
        el.classList.remove('editor-index-entry');
        delete el.dataset.indexLevel;
      }
      recordPostActionState();
      scheduleAutoSave();
      renderFloatingIndexList();
    });

    row.appendChild(labelSpan);
    row.appendChild(delBtn);

    row.addEventListener('click', () => {
      const editorContainer = document.getElementById('editor-container');
      anchorReturnState = {
        notebookId: activeNotebookId,
        sectionId: activeSectionId,
        pageId: activePageId,
        scrollTop: editorContainer ? editorContainer.scrollTop : 0
      };

      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('anchor-flash');
      setTimeout(() => el.classList.remove('anchor-flash'), 1800);

      const returnBar = document.getElementById('anchor-return-bar');
      if (returnBar) returnBar.style.display = 'flex';
      if (floatingIndexPopup) floatingIndexPopup.style.display = 'none';
    });

    floatingIndexList.appendChild(row);
  });
}

function refreshFloatingIndexIfOpen() {
  if (floatingIndexPopup && floatingIndexPopup.style.display !== 'none') {
    renderFloatingIndexList();
  }
}

document.getElementById('floating-index-toggle-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!floatingIndexPopup) return;
  const isOpen = floatingIndexPopup.style.display === 'flex';
  closeAllPopovers();
  if (!isOpen) {
    renderFloatingIndexList();
    const rect = e.currentTarget.getBoundingClientRect();
    floatingIndexPopup.style.display = 'flex';
    floatingIndexPopup.style.top = Math.max(52, rect.top) + 'px';
    floatingIndexPopup.style.left = Math.min(window.innerWidth - 310, rect.right + 8) + 'px';
  }
});

document.getElementById('close-floating-index-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (floatingIndexPopup) floatingIndexPopup.style.display = 'none';
});

/* ==========================================================================
   ESPAÇAMENTO ENTRE LINHAS E ENTRE PARÁGRAFOS (0, 3, 5, 8, 12, 18 OU DIGITADO)
   ========================================================================== */
const spacingPopover = document.getElementById('spacing-popover');
const lineSpacingInput = document.getElementById('line-spacing-input');
const paraSpacingInput = document.getElementById('para-spacing-input');

document.getElementById('spacing-menu-btn')?.addEventListener('mousedown', (e) => {
  e.preventDefault();
  saveCurrentSelection();
});

document.getElementById('spacing-menu-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  positionPopoverBelow(spacingPopover, e.currentTarget);
});

const ftAlignPopover = document.getElementById('ft-align-popover');

document.getElementById('ft-align-menu-btn')?.addEventListener('mousedown', (e) => {
  e.preventDefault();
  saveCurrentSelection();
});

document.getElementById('ft-align-menu-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  positionPopoverBelow(ftAlignPopover, e.currentTarget);
});

document.querySelectorAll('.ft-align-choice').forEach(btn => {
  btn.addEventListener('mousedown', (e) => e.preventDefault());
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const align = btn.getAttribute('data-align');
    restoreSavedSelection();
    applyAlignment(align);
    if (ftAlignPopover) ftAlignPopover.style.display = 'none';
  });
});

document.getElementById('ft-spacing-btn')?.addEventListener('mousedown', (e) => {
  e.preventDefault();
  saveCurrentSelection();
});

document.getElementById('ft-spacing-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  positionPopoverBelow(spacingPopover, e.currentTarget);
});

document.getElementById('close-spacing-popover')?.addEventListener('click', () => {
  spacingPopover.style.display = 'none';
});

function getTargetBlocksForSpacing() {
  if (selectedCells.size > 0) {
    return Array.from(selectedCells);
  }
  restoreSavedSelection();
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) {
    if (activeCell && activeTable && activeTable.contains(activeCell)) return [activeCell];
    return [];
  }

  const blocks = collectSelectedParagraphBlocks(sel);
  if (blocks.length > 0) return blocks;

  const single = getClosestBlock(sel.anchorNode);
  if (single && single !== editorCanvas) return [single];
  return [];
}

function applyLineSpacingPx(pxVal) {
  const val = Math.max(0, Math.min(100, parseFloat(pxVal) || 0));
  if (lineSpacingInput) lineSpacingInput.value = val;

  const targets = getTargetBlocksForSpacing();
  if (targets.length === 0) {
    showToast('Selecione um trecho ou coloque o cursor no parágrafo.');
    return;
  }

  pushUndoState();
  targets.forEach(blk => {
    const compSize = parseFloat(window.getComputedStyle(blk).fontSize) || 15;
    const targetLH = (compSize + val) + 'px';
    blk.style.lineHeight = targetLH;
    blk.dataset.lineSpacing = val;
    blk.querySelectorAll('span, b, strong, i, em, u, a').forEach(inlineEl => {
      if (!inlineEl.classList.contains('list-bullet-marker')) {
        inlineEl.style.lineHeight = targetLH;
      }
    });
  });
  recordPostActionState();
  scheduleAutoSave();
}

function applyParagraphSpacingPx(pxVal) {
  const val = Math.max(0, Math.min(120, parseFloat(pxVal) || 0));
  if (paraSpacingInput) paraSpacingInput.value = val;

  const targets = getTargetBlocksForSpacing();
  if (targets.length === 0) {
    showToast('Selecione um trecho ou coloque o cursor no parágrafo.');
    return;
  }

  pushUndoState();
  targets.forEach(blk => {
    blk.style.marginBottom = val + 'px';
  });
  recordPostActionState();
  scheduleAutoSave();
}

lineSpacingInput?.addEventListener('change', () => applyLineSpacingPx(lineSpacingInput.value));
lineSpacingInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    applyLineSpacingPx(lineSpacingInput.value);
  }
});

paraSpacingInput?.addEventListener('change', () => applyParagraphSpacingPx(paraSpacingInput.value));
paraSpacingInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    applyParagraphSpacingPx(paraSpacingInput.value);
  }
});

document.querySelectorAll('.spacing-presets-row').forEach(row => {
  const targetType = row.dataset.spacingTarget;
  row.querySelectorAll('.spacing-preset-btn').forEach(btn => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const val = parseFloat(btn.dataset.val);
      if (targetType === 'line') {
        applyLineSpacingPx(val);
      } else {
        applyParagraphSpacingPx(val);
      }
    });
  });
});

/* ==========================================================================
   BOTÃO ÚNICO DE ESTILOS
   ========================================================================== */
const stylesPopover = document.getElementById('styles-popover');
const stylesPopoverList = document.getElementById('styles-popover-list');
const styleEditorModal = document.getElementById('style-editor-modal');

document.getElementById('styles-menu-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  saveCurrentSelection();
  renderStylesList();
  positionPopoverBelow(stylesPopover, e.currentTarget);
});

function renderStylesList() {
  stylesPopoverList.innerHTML = '';
  if (presets.length === 0) {
    stylesPopoverList.innerHTML = '<div class="empty-popover-msg">Nenhum estilo criado. Clique em + acima.</div>';
    return;
  }

  presets.forEach(p => {
    const s = p.style_json || {};
    const row = document.createElement('div');
    row.className = 'popover-item-row';

    const preview = document.createElement('span');
    preview.className = 'popover-item-preview';
    preview.textContent = p.name;
    preview.style.fontWeight = s.bold ? 'bold' : 'normal';
    preview.style.fontStyle = s.italic ? 'italic' : 'normal';
    preview.style.textDecoration = s.underline ? 'underline' : 'none';
    preview.style.color = s.color || '#1c1b1f';

    const actions = document.createElement('div');
    actions.className = 'item-actions';
    actions.style.opacity = '1';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'mini-icon-btn';
    editBtn.title = 'Editar Estilo';
    editBtn.textContent = '✎';
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openStyleModal(p);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-delete-x';
    delBtn.title = 'Excluir Estilo';
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await sb.from('user_presets').delete().eq('id', p.id);
      presets = presets.filter(item => item.id !== p.id);
      renderStylesList();
    });

    actions.appendChild(editBtn);
    actions.appendChild(delBtn);
    row.appendChild(preview);
    row.appendChild(actions);

    row.addEventListener('click', () => {
      restoreSavedSelection();
      applyFormatting(el => {
        if (s.size) {
          el.style.fontSize = s.size + 'px';
          el.style.lineHeight = '1.35';
        }
        el.style.fontWeight = s.bold ? 'bold' : 'normal';
        el.style.fontStyle = s.italic ? 'italic' : 'normal';
        el.style.textDecoration = s.underline ? 'underline' : 'none';
        if (s.color) el.style.color = s.color;
      });
      stylesPopover.style.display = 'none';
    });

    stylesPopoverList.appendChild(row);
  });
}

function openStyleModal(presetToEdit = null) {
  stylesPopover.style.display = 'none';
  editingStyleId = presetToEdit ? presetToEdit.id : null;
  document.getElementById('style-modal-title').textContent = presetToEdit ? 'Editar Estilo' : 'Novo Estilo';

  const s = presetToEdit?.style_json || {};
  document.getElementById('style-name-input').value = presetToEdit ? presetToEdit.name : '';
  document.getElementById('style-opt-bold').classList.toggle('active', !!s.bold);
  document.getElementById('style-opt-italic').classList.toggle('active', !!s.italic);
  document.getElementById('style-opt-underline').classList.toggle('active', !!s.underline);
  document.getElementById('style-opt-size').value = s.size || 15;
  document.getElementById('style-opt-color').value = s.color || '#1c1b1f';

  styleEditorModal.classList.add('open');
  document.getElementById('style-name-input').focus();
}

document.getElementById('open-new-style-modal-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  openStyleModal(null);
});

['style-opt-bold', 'style-opt-italic', 'style-opt-underline'].forEach(id => {
  document.getElementById(id)?.addEventListener('click', (e) => {
    e.currentTarget.classList.toggle('active');
  });
});

document.getElementById('style-modal-cancel-btn')?.addEventListener('click', () => {
  styleEditorModal.classList.remove('open');
});

document.getElementById('style-modal-save-btn')?.addEventListener('click', async () => {
  const name = document.getElementById('style-name-input').value.trim();
  if (!name) return;

  const styleObj = {
    bold: document.getElementById('style-opt-bold').classList.contains('active'),
    italic: document.getElementById('style-opt-italic').classList.contains('active'),
    underline: document.getElementById('style-opt-underline').classList.contains('active'),
    size: parseInt(document.getElementById('style-opt-size').value, 10) || 15,
    color: document.getElementById('style-opt-color').value
  };

  setSyncStatus('saving', 'Salvando estilo...');
  if (editingStyleId) {
    const { data } = await sb.from('user_presets')
      .update({ name, style_json: styleObj })
      .eq('id', editingStyleId)
      .select().single();
    if (data) {
      const idx = presets.findIndex(p => p.id === editingStyleId);
      if (idx !== -1) presets[idx] = data;
    }
  } else {
    const { data } = await sb.from('user_presets')
      .insert({ user_id: currentUser.id, name, style_json: styleObj })
      .select().single();
    if (data) presets.push(data);
  }

  setSyncStatus('', 'Sincronizado');
  styleEditorModal.classList.remove('open');
  renderStylesList();
});

/* ==========================================================================
   BOTÃO ÚNICO DE DESTAQUE (CALLOUTS) E FILTRO GLOBAL DE MARCADORES
   ========================================================================== */
const calloutsPopover = document.getElementById('callouts-popover');
const calloutsPopoverList = document.getElementById('callouts-popover-list');
const calloutEditorModal = document.getElementById('callout-editor-modal');

document.getElementById('callouts-menu-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  saveCurrentSelection();
  renderCalloutsList();
  positionPopoverBelow(calloutsPopover, e.currentTarget);
});

function darkenHexColor(hex, percent = 42) {
  let clean = hex.replace('#', '');
  if (clean.length === 3) clean = clean.split('').map(c => c + c).join('');
  const num = parseInt(clean, 16);
  const factor = 1 - (percent / 100);
  const r = Math.max(0, Math.min(255, Math.round(((num >> 16) & 255) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(((num >> 8) & 255) * factor)));
  const b = Math.max(0, Math.min(255, Math.round((num & 255) * factor)));
  return '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('');
}

function renderCalloutsList() {
  calloutsPopoverList.innerHTML = '';
  if (calloutPresets.length === 0) {
    calloutsPopoverList.innerHTML = '<div class="empty-popover-msg">Nenhum destaque criado. Clique em + acima.</div>';
    return;
  }

  calloutPresets.forEach(item => {
    const cleanName = item.name.replace(/^__CALLOUT__/, '');
    const cfg = item.style_json || { color: '#e3f2fd', showTitle: false };

    const row = document.createElement('div');
    row.className = 'popover-item-row';

    const preview = document.createElement('span');
    preview.className = 'popover-item-preview';
    preview.innerHTML = `<span class="callout-color-dot" style="background:${cfg.color}"></span><span>${escapeHtml(cleanName)}</span>`;

    const actions = document.createElement('div');
    actions.className = 'item-actions';
    actions.style.opacity = '1';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'mini-icon-btn';
    editBtn.title = 'Editar Destaque';
    editBtn.textContent = '✎';
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openCalloutModal(item);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-delete-x';
    delBtn.title = 'Excluir Destaque';
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await sb.from('user_presets').delete().eq('id', item.id);
      calloutPresets = calloutPresets.filter(c => c.id !== item.id);
      renderCalloutsList();
    });

    actions.appendChild(editBtn);
    actions.appendChild(delBtn);
    row.appendChild(preview);
    row.appendChild(actions);

    row.addEventListener('click', () => {
      restoreSavedSelection();
      insertCustomCalloutBox(cleanName, cfg.color, !!cfg.showTitle);
      calloutsPopover.style.display = 'none';
    });

    calloutsPopoverList.appendChild(row);
  });
}

function openCalloutModal(calloutToEdit = null) {
  calloutsPopover.style.display = 'none';
  editingCalloutId = calloutToEdit ? calloutToEdit.id : null;
  document.getElementById('callout-modal-title').textContent = calloutToEdit ? 'Editar Destaque' : 'Novo Destaque';

  const cfg = calloutToEdit?.style_json || { color: '#e3f2fd', showTitle: true };
  document.getElementById('callout-name-input').value = calloutToEdit ? calloutToEdit.name.replace(/^__CALLOUT__/, '') : '';
  document.getElementById('callout-opt-color').value = cfg.color || '#e3f2fd';
  document.getElementById('callout-opt-show-title').checked = cfg.showTitle !== false;

  calloutEditorModal.classList.add('open');
  document.getElementById('callout-name-input').focus();
}

document.getElementById('open-new-callout-modal-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  openCalloutModal(null);
});

document.getElementById('callout-modal-cancel-btn')?.addEventListener('click', () => {
  calloutEditorModal.classList.remove('open');
});

document.getElementById('callout-modal-save-btn')?.addEventListener('click', async () => {
  const label = document.getElementById('callout-name-input').value.trim();
  if (!label) return;

  const styleObj = {
    color: document.getElementById('callout-opt-color').value,
    showTitle: document.getElementById('callout-opt-show-title').checked
  };
  const dbName = '__CALLOUT__' + label;

  setSyncStatus('saving', 'Salvando destaque...');
  if (editingCalloutId) {
    const { data } = await sb.from('user_presets')
      .update({ name: dbName, style_json: styleObj })
      .eq('id', editingCalloutId)
      .select().single();
    if (data) {
      const idx = calloutPresets.findIndex(c => c.id === editingCalloutId);
      if (idx !== -1) calloutPresets[idx] = data;
    }
  } else {
    const { data } = await sb.from('user_presets')
      .insert({ user_id: currentUser.id, name: dbName, style_json: styleObj })
      .select().single();
    if (data) calloutPresets.push(data);
  }

  setSyncStatus('', 'Sincronizado');
  calloutEditorModal.classList.remove('open');
  renderCalloutsList();
});

function clearAllBackgroundsFromFragment(fragment) {
  if (!fragment) return;
  fragment.querySelectorAll('*').forEach(el => {
    el.removeAttribute('bgcolor');
    if (el.style) {
      el.style.removeProperty('background');
      el.style.removeProperty('background-color');
    }
    if (el.getAttribute('style') === '') {
      el.removeAttribute('style');
    }
  });
}

function insertCustomCalloutBox(label, bgColor, showTitle) {
  pushUndoState();
  const sel = window.getSelection();
  const darkerTone = darkenHexColor(bgColor, 45);

  const box = document.createElement('div');
  box.className = 'callout-box align-left';
  box.dataset.calloutType = label;
  box.style.backgroundColor = bgColor;
  box.style.borderLeftColor = darkerTone;

  if (showTitle && label) {
    const badge = document.createElement('span');
    badge.className = 'callout-badge-title';
    badge.contentEditable = 'false';
    badge.style.color = darkerTone;
    badge.textContent = label;
    box.appendChild(badge);
  }

  const contentDiv = document.createElement('div');
  contentDiv.className = 'callout-content';
  contentDiv.style.margin = '0';

  let hasSelection = false;
  if (sel && sel.rangeCount > 0 && !sel.isCollapsed && editorCanvas.contains(sel.anchorNode)) {
    const range = sel.getRangeAt(0);
    const extracted = range.extractContents();
    // Preserva negritos, itálicos, sublinhados, cores e tamanhos, removendo apenas fundos brancos
    clearAllBackgroundsFromFragment(extracted);
    if (extracted.textContent.trim().length > 0 || extracted.querySelector('img, ul, ol, table')) {
      contentDiv.appendChild(extracted);
      hasSelection = true;
    }
  }

  if (!hasSelection) {
    const p = document.createElement('p');
    p.style.margin = '0';
    p.textContent = 'Texto destacado...';
    contentDiv.appendChild(p);
  }

  box.appendChild(contentDiv);
  insertNodeAtCursor(box);

  if (!box.nextElementSibling) {
    const afterP = document.createElement('p');
    afterP.innerHTML = '<br>';
    box.after(afterP);
  }

  setupCalloutInteractions(box);
  normalizeAllBlocksLineHeight();

  // Posiciona o cursor ao final do texto dentro do marcador
  if (sel) {
    const newRange = document.createRange();
    newRange.selectNodeContents(contentDiv);
    newRange.collapse(false);
    sel.removeAllRanges();
    sel.addRange(newRange);
  }

  recordPostActionState();
  scheduleAutoSave();
}

/* ==========================================================================
   FILTRO DE MARCADORES (POR TÍTULO, CADERNO, SEÇÃO E PÁGINA)
   ========================================================================== */
const calloutFilterModal = document.getElementById('callout-filter-modal');
const filterCalloutTypeSelect = document.getElementById('filter-callout-type');
const filterCalloutNotebookSelect = document.getElementById('filter-callout-notebook');
const filterCalloutSectionSelect = document.getElementById('filter-callout-section');
const filterCalloutPageSelect = document.getElementById('filter-callout-page');
const filterCalloutCountEl = document.getElementById('filter-callout-count');
const calloutFilterResultsEl = document.getElementById('callout-filter-results');

let allScannedCalloutsCache = [];

function resolveCalloutLabelFromElement(boxEl) {
  const dataType = (boxEl.dataset?.calloutType || '').trim();
  if (dataType) return dataType;

  const badgeText = (boxEl.querySelector('.callout-badge-title')?.textContent || '').trim();
  if (badgeText) return badgeText;

  const rawBg = boxEl.style.backgroundColor || '';
  if (rawBg) {
    const hexBg = rgbToHex(rawBg).toLowerCase();
    const matchedPreset = calloutPresets.find(cp => (cp.style_json?.color || '').toLowerCase() === hexBg);
    if (matchedPreset) {
      return matchedPreset.name.replace(/^__CALLOUT__/, '').trim();
    }
  }

  return 'Sem título';
}

function collectAllCalloutsAcrossWorkspace() {
  const results = [];
  const parser = new DOMParser();

  pages.forEach(pg => {
    const sec = sections.find(s => s.id === pg.section_id);
    if (!sec) return;
    const nb = notebooks.find(n => n.id === sec.notebook_id);
    if (!nb) return;

    const htmlToScan = (pg.id === activePageId)
      ? getCleanEditorHtmlSnapshot()
      : (pg.content || '');

    if (!htmlToScan || !htmlToScan.includes('callout-box')) return;

    const doc = parser.parseFromString(htmlToScan, 'text/html');
    const boxes = Array.from(doc.querySelectorAll('.callout-box'));

    boxes.forEach((boxEl, boxIdx) => {
      const label = resolveCalloutLabelFromElement(boxEl);
      const bgColor = boxEl.style.backgroundColor || '#e3f2fd';
      const borderColor = boxEl.style.borderLeftColor || darkenHexColor(rgbToHex(bgColor), 45);

      const contentClone = (boxEl.querySelector('.callout-content') || boxEl).cloneNode(true);
      contentClone.querySelectorAll('.callout-badge-title, .callout-handle').forEach(el => el.remove());
      const snippetText = (contentClone.textContent || '')
        .replace(/\u200B/g, '')
        .replace(/\s+/g, ' ')
        .trim() || '(Marcador sem texto)';

      results.push({
        notebookId: nb.id,
        notebookName: nb.name,
        sectionId: sec.id,
        sectionName: sec.name,
        pageId: pg.id,
        pageTitle: pg.title || 'Sem título',
        calloutIndex: boxIdx,
        label,
        bgColor,
        borderColor,
        snippetText
      });
    });
  });

  return results;
}

function populateCalloutFilterTypeOptions() {
  if (!filterCalloutTypeSelect) return;
  const prevVal = filterCalloutTypeSelect.value || '__ALL__';

  const titlesSet = new Set();
  calloutPresets.forEach(cp => {
    const clean = cp.name.replace(/^__CALLOUT__/, '').trim();
    if (clean) titlesSet.add(clean);
  });
  allScannedCalloutsCache.forEach(item => {
    if (item.label) titlesSet.add(item.label);
  });

  filterCalloutTypeSelect.innerHTML = '<option value="__ALL__">Todos os marcadores</option>';
  Array.from(titlesSet).forEach(title => {
    const opt = document.createElement('option');
    opt.value = title;
    opt.textContent = title;
    filterCalloutTypeSelect.appendChild(opt);
  });

  if (Array.from(filterCalloutTypeSelect.options).some(o => o.value === prevVal)) {
    filterCalloutTypeSelect.value = prevVal;
  } else {
    filterCalloutTypeSelect.value = '__ALL__';
  }
}

function populateCalloutFilterNotebookOptions() {
  if (!filterCalloutNotebookSelect) return;
  const prevVal = filterCalloutNotebookSelect.value || '__ALL__';

  filterCalloutNotebookSelect.innerHTML = '<option value="__ALL__">Todos os cadernos</option>';
  notebooks.forEach(nb => {
    const opt = document.createElement('option');
    opt.value = nb.id;
    opt.textContent = nb.name;
    filterCalloutNotebookSelect.appendChild(opt);
  });

  if (Array.from(filterCalloutNotebookSelect.options).some(o => o.value === prevVal)) {
    filterCalloutNotebookSelect.value = prevVal;
  } else {
    filterCalloutNotebookSelect.value = '__ALL__';
  }
}

function populateCalloutFilterSectionOptions() {
  if (!filterCalloutSectionSelect) return;
  const selectedNbId = filterCalloutNotebookSelect.value;
  const prevVal = filterCalloutSectionSelect.value || '__ALL__';

  filterCalloutSectionSelect.innerHTML = '<option value="__ALL__">Todas as seções</option>';
  const filteredSecs = selectedNbId === '__ALL__'
    ? sections
    : sections.filter(s => s.notebook_id === selectedNbId);

  filteredSecs.forEach(sec => {
    const opt = document.createElement('option');
    opt.value = sec.id;
    if (selectedNbId === '__ALL__') {
      const parentNb = notebooks.find(n => n.id === sec.notebook_id);
      opt.textContent = parentNb ? `${parentNb.name} › ${sec.name}` : sec.name;
    } else {
      opt.textContent = sec.name;
    }
    filterCalloutSectionSelect.appendChild(opt);
  });

  if (Array.from(filterCalloutSectionSelect.options).some(o => o.value === prevVal)) {
    filterCalloutSectionSelect.value = prevVal;
  } else {
    filterCalloutSectionSelect.value = '__ALL__';
  }
}

function populateCalloutFilterPageOptions() {
  if (!filterCalloutPageSelect) return;
  const selectedNbId = filterCalloutNotebookSelect.value;
  const selectedSecId = filterCalloutSectionSelect.value;
  const prevVal = filterCalloutPageSelect.value || '__ALL__';

  filterCalloutPageSelect.innerHTML = '<option value="__ALL__">Todas as páginas</option>';

  const allowedSecIds = selectedSecId !== '__ALL__'
    ? new Set([selectedSecId])
    : new Set(
        (selectedNbId === '__ALL__' ? sections : sections.filter(s => s.notebook_id === selectedNbId))
          .map(s => s.id)
      );

  const filteredPages = pages.filter(p => allowedSecIds.has(p.section_id));
  filteredPages.forEach(pg => {
    const opt = document.createElement('option');
    opt.value = pg.id;
    if (selectedSecId === '__ALL__') {
      const sec = sections.find(s => s.id === pg.section_id);
      opt.textContent = sec ? `${sec.name} › ${pg.title || 'Sem título'}` : (pg.title || 'Sem título');
    } else {
      opt.textContent = pg.title || 'Sem título';
    }
    filterCalloutPageSelect.appendChild(opt);
  });

  if (Array.from(filterCalloutPageSelect.options).some(o => o.value === prevVal)) {
    filterCalloutPageSelect.value = prevVal;
  } else {
    filterCalloutPageSelect.value = '__ALL__';
  }
}

function renderFilteredCalloutResults() {
  if (!calloutFilterResultsEl) return;

  const selType = filterCalloutTypeSelect.value;
  const selNb = filterCalloutNotebookSelect.value;
  const selSec = filterCalloutSectionSelect.value;
  const selPage = filterCalloutPageSelect.value;

  const filtered = allScannedCalloutsCache.filter(item => {
    if (selType !== '__ALL__' && item.label.toLowerCase() !== selType.toLowerCase()) return false;
    if (selNb !== '__ALL__' && item.notebookId !== selNb) return false;
    if (selSec !== '__ALL__' && item.sectionId !== selSec) return false;
    if (selPage !== '__ALL__' && item.pageId !== selPage) return false;
    return true;
  });

  if (filterCalloutCountEl) {
    filterCalloutCountEl.textContent = filtered.length === 1
      ? '1 marcador encontrado'
      : `${filtered.length} marcadores encontrados`;
  }

  calloutFilterResultsEl.innerHTML = '';

  if (filtered.length === 0) {
    calloutFilterResultsEl.innerHTML = '<div class="empty-popover-msg">Nenhum marcador encontrado com os filtros selecionados.</div>';
    return;
  }

  filtered.forEach(item => {
    const card = document.createElement('div');
    card.className = 'filtered-callout-card';
    card.style.backgroundColor = item.bgColor;
    card.style.borderLeftColor = item.borderColor;

    const darkerTitle = darkenHexColor(rgbToHex(item.bgColor), 45);
    card.innerHTML = `
      <div class="filtered-callout-card-top">
        <span class="filtered-callout-badge" style="color:${darkerTitle}">${escapeHtml(item.label)}</span>
        <span class="filtered-callout-path" title="${escapeHtml(item.notebookName)} › ${escapeHtml(item.sectionName)} › ${escapeHtml(item.pageTitle)}">
          ${escapeHtml(item.notebookName)} › ${escapeHtml(item.sectionName)} › ${escapeHtml(item.pageTitle)}
        </span>
      </div>
      <div class="filtered-callout-snippet">${escapeHtml(item.snippetText)}</div>
    `;

    card.addEventListener('click', () => {
      navigateToFilteredCallout(item);
    });

    calloutFilterResultsEl.appendChild(card);
  });
}

async function navigateToFilteredCallout(item) {
  calloutFilterModal?.classList.remove('open');

  const editorContainer = document.getElementById('editor-container');
  anchorReturnState = {
    notebookId: activeNotebookId,
    sectionId: activeSectionId,
    pageId: activePageId,
    scrollTop: editorContainer ? editorContainer.scrollTop : 0
  };

  if (item.pageId !== activePageId) {
    await saveCurrentPageToSupabase();
    activeNotebookId = item.notebookId;
    activeSectionId = item.sectionId;
    activePageId = item.pageId;
    if (activeNotebookId) expandedNotebookIds.add(activeNotebookId);
    renderAllNav();
  }

  setTimeout(() => {
    const boxes = editorCanvas.querySelectorAll('.callout-box');
    const targetBox = boxes[item.calloutIndex];
    if (targetBox) {
      targetBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      targetBox.classList.add('anchor-flash');
      setTimeout(() => targetBox.classList.remove('anchor-flash'), 1800);
      const returnBar = document.getElementById('anchor-return-bar');
      if (returnBar) returnBar.style.display = 'flex';
    } else {
      showToast('Marcador não localizado na página.');
    }
  }, 80);
}

function openCalloutFilterModal() {
  closeAllPopovers();
  allScannedCalloutsCache = collectAllCalloutsAcrossWorkspace();

  populateCalloutFilterTypeOptions();
  populateCalloutFilterNotebookOptions();
  populateCalloutFilterSectionOptions();
  populateCalloutFilterPageOptions();
  renderFilteredCalloutResults();

  calloutFilterModal?.classList.add('open');
}

document.getElementById('filter-callouts-btn')?.addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  openCalloutFilterModal();
});

document.getElementById('close-callout-filter-btn')?.addEventListener('click', () => {
  calloutFilterModal?.classList.remove('open');
});

filterCalloutTypeSelect?.addEventListener('change', renderFilteredCalloutResults);

filterCalloutNotebookSelect?.addEventListener('change', () => {
  populateCalloutFilterSectionOptions();
  populateCalloutFilterPageOptions();
  renderFilteredCalloutResults();
});

filterCalloutSectionSelect?.addEventListener('change', () => {
  populateCalloutFilterPageOptions();
  renderFilteredCalloutResults();
});

filterCalloutPageSelect?.addEventListener('change', renderFilteredCalloutResults);

document.getElementById('reset-callout-filters-btn')?.addEventListener('click', () => {
  if (filterCalloutTypeSelect) filterCalloutTypeSelect.value = '__ALL__';
  if (filterCalloutNotebookSelect) filterCalloutNotebookSelect.value = '__ALL__';
  populateCalloutFilterSectionOptions();
  if (filterCalloutSectionSelect) filterCalloutSectionSelect.value = '__ALL__';
  populateCalloutFilterPageOptions();
  if (filterCalloutPageSelect) filterCalloutPageSelect.value = '__ALL__';
  renderFilteredCalloutResults();
});

/* ==========================================================================
   LISTAS: ALINHAMENTO PERFEITO (FLEX), ENTER, BACKSPACE, TAB E CORES
   ========================================================================== */
const listPopover = document.getElementById('list-popover');

function renderListPresetColors() {
  const container = document.getElementById('list-preset-colors');
  if (!container) return;
  container.innerHTML = '';

  textColorPalette.forEach(hex => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'palette-color-btn';
    btn.style.backgroundColor = hex;
    btn.title = 'Cor do marcador: ' + hex;

    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      activeListColor = hex;

      const targets = selectedBullets.length > 0 ? selectedBullets : (activeBulletEl ? [activeBulletEl] : []);
      if (targets.length > 0) {
        pushUndoState();
        targets.forEach(b => b.style.color = hex);
        recordPostActionState();
        scheduleAutoSave();
      } else {
        restoreSavedSelection();
        convertSelectionToCustomList('•', hex);
      }
      listPopover.style.display = 'none';
    });

    container.appendChild(btn);
  });
}

document.getElementById('list-menu-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  saveCurrentSelection();
  renderListPresetColors();
  positionPopoverBelow(listPopover, e.currentTarget);
});

document.getElementById('close-list-popover')?.addEventListener('click', () => {
  listPopover.style.display = 'none';
});

document.querySelectorAll('.list-sym-choice').forEach(btn => {
  btn.addEventListener('mousedown', (e) => e.preventDefault());
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const sym = btn.getAttribute('data-sym');
    restoreSavedSelection();
    convertSelectionToCustomList(sym, activeListColor);
    listPopover.style.display = 'none';
  });
});

function toRoman(num) {
  const lookup = [
    ['M', 1000], ['CM', 900], ['D', 500], ['CD', 400],
    ['C', 100], ['XC', 90], ['L', 50], ['XL', 40],
    ['X', 10], ['IX', 9], ['V', 5], ['IV', 4], ['I', 1]
  ];
  let res = '';
  let n = Math.max(1, num);
  for (const [roman, val] of lookup) {
    while (n >= val) {
      res += roman;
      n -= val;
    }
  }
  return res;
}

function fromRoman(str) {
  const map = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  const s = str.toUpperCase();
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const cur = map[s[i]] || 0;
    const next = map[s[i + 1]] || 0;
    if (cur < next) total -= cur;
    else total += cur;
  }
  return total || 1;
}

function formatSequenceMarker(baseSym, indexZeroBased) {
  if (baseSym === '1.') return `${indexZeroBased + 1}.`;
  if (baseSym === 'a.') return `${String.fromCharCode(97 + (indexZeroBased % 26))}.`;
  if (baseSym === 'A.') return `${String.fromCharCode(65 + (indexZeroBased % 26))}.`;
  if (baseSym === 'I.') return `${toRoman(indexZeroBased + 1)}.`;
  return baseSym;
}

function getNextListMarker(currentSym) {
  const trimmed = currentSym.trim();

  const numMatch = trimmed.match(/^(\d+)\.$/);
  if (numMatch) {
    return `${parseInt(numMatch[1], 10) + 1}.`;
  }

  const romanMatch = trimmed.match(/^([IVXLCDM]+)\.$/i);
  if (romanMatch && /^[IVXLCDM]+$/i.test(romanMatch[1])) {
    const isLower = romanMatch[1] === romanMatch[1].toLowerCase();
    if (romanMatch[1].length > 1 || ['I', 'V', 'X', 'L', 'C', 'D', 'M'].includes(romanMatch[1].toUpperCase())) {
      const nextRom = toRoman(fromRoman(romanMatch[1]) + 1);
      return (isLower ? nextRom.toLowerCase() : nextRom) + '.';
    }
  }

  const letterMatch = trimmed.match(/^([a-zA-Z])\.$/);
  if (letterMatch) {
    const code = letterMatch[1].charCodeAt(0);
    if (code >= 97 && code < 122) return `${String.fromCharCode(code + 1)}.`;
    if (code === 122) return 'a.';
    if (code >= 65 && code < 90) return `${String.fromCharCode(code + 1)}.`;
    if (code === 90) return 'A.';
  }

  return trimmed;
}

function isRangeTouchOnlyAtEnd(range, el) {
  if (!range || !el) return false;
  try {
    const elRange = document.createRange();
    elRange.selectNodeContents(el);
    return range.compareBoundaryPoints(Range.START_TO_END, elRange) === 0;
  } catch (_) {
    return false;
  }
}

function isRangeTouchOnlyAtStart(range, el) {
  if (!range || !el) return false;
  try {
    const elRange = document.createRange();
    elRange.selectNodeContents(el);
    return range.compareBoundaryPoints(Range.END_TO_START, elRange) === 0;
  } catch (_) {
    return false;
  }
}

function collectSelectedParagraphBlocks(sel) {
  const blocks = [];
  if (!sel || sel.rangeCount === 0) return blocks;

  const range = sel.getRangeAt(0);
  if (range.collapsed) {
    const single = getClosestBlock(range.startContainer);
    if (single && single !== editorCanvas) blocks.push(single);
    return blocks;
  }

  const candidates = editorCanvas.querySelectorAll('p, div, h1, h2, h3, blockquote, li');

  candidates.forEach(el => {
    if (el === editorCanvas) return;
    if (el.classList.contains('callout-box') ||
        el.classList.contains('callout-content') ||
        el.classList.contains('callout-handle') ||
        el.classList.contains('list-item-content') ||
        el.classList.contains('col-resizer') ||
        el.classList.contains('row-resizer') ||
        el.classList.contains('table-corner-resizer') ||
        el.classList.contains('resizable-img-wrapper')) return;
    if (el.querySelector('p, div:not(.list-item-content), li, table')) return;

    if (sel.containsNode(el, true)) {
      if (isRangeTouchOnlyAtEnd(range, el) || isRangeTouchOnlyAtStart(range, el)) return;
      blocks.push(el);
    }
  });

  if (blocks.length === 0) {
    const single = getClosestBlock(range.startContainer);
    if (single && single !== editorCanvas) blocks.push(single);
  }
  return blocks;
}

function createListItemElement(symbolText, textContent, color = activeListColor, level = 0) {
  const li = document.createElement('li');
  li.dataset.level = String(level);
  li.style.display = 'flex';
  li.style.alignItems = 'baseline';
  li.style.flexWrap = 'nowrap';
  if (level > 0) li.style.marginLeft = (level * 28) + 'px';

  const bullet = document.createElement('span');
  bullet.className = 'list-bullet-marker';
  bullet.contentEditable = 'false';
  bullet.textContent = symbolText;
  bullet.style.color = color;
  bullet.style.fontSize = '15px';
  bullet.style.flexShrink = '0';

  const contentSpan = document.createElement('span');
  contentSpan.className = 'list-item-content';
  contentSpan.style.display = 'inline-block';
  contentSpan.style.flex = '1';
  contentSpan.style.minWidth = '0';
  contentSpan.style.whiteSpace = 'pre-wrap';

  if (textContent) {
    contentSpan.textContent = textContent;
  } else {
    contentSpan.appendChild(document.createTextNode('\u200B'));
  }

  li.appendChild(bullet);
  li.appendChild(contentSpan);
  return li;
}

function createListItemElementFromHtml(symbolText, innerHtml, color = activeListColor, level = 0) {
  const li = document.createElement('li');
  li.dataset.level = String(level);
  li.style.display = 'flex';
  li.style.alignItems = 'baseline';
  li.style.flexWrap = 'nowrap';
  if (level > 0) li.style.marginLeft = (level * 28) + 'px';

  const bullet = document.createElement('span');
  bullet.className = 'list-bullet-marker';
  bullet.contentEditable = 'false';
  bullet.textContent = symbolText;
  bullet.style.color = color;
  bullet.style.fontSize = '15px';
  bullet.style.flexShrink = '0';

  const contentSpan = document.createElement('span');
  contentSpan.className = 'list-item-content';
  contentSpan.style.display = 'inline-block';
  contentSpan.style.flex = '1';
  contentSpan.style.minWidth = '0';
  contentSpan.style.whiteSpace = 'pre-wrap';

  const cleanedHtml = (innerHtml || '')
    .replace(/<\/(p|div)>/gi, '<br>')
    .replace(/<(p|div)[^>]*>/gi, '')
    .replace(/(<br\s*\/?>\s*){2,}/gi, '<br>')
    .replace(/^(<br\s*\/?>)+|(<br\s*\/?>)+$/gi, '')
    .trim();

  if (cleanedHtml) {
    contentSpan.innerHTML = cleanedHtml;
  } else {
    contentSpan.appendChild(document.createTextNode('\u200B'));
  }

  li.appendChild(bullet);
  li.appendChild(contentSpan);
  return li;
}

function getListItemHtmlWithoutBullet(li) {
  const contentBox = li.querySelector('.list-item-content');
  if (contentBox) return contentBox.innerHTML.replace(/\u200B/g, '').trim();

  const clone = li.cloneNode(true);
  clone.querySelectorAll('.list-bullet-marker').forEach(b => b.remove());
  return clone.innerHTML.replace(/\u200B/g, '').trim();
}

function getListItemTextWithoutBullet(li) {
  const contentBox = li.querySelector('.list-item-content');
  if (contentBox) return contentBox.textContent.replace(/\u200B/g, '').trim();

  let text = '';
  li.childNodes.forEach(node => {
    if (node.nodeType === 1 && node.classList.contains('list-bullet-marker')) return;
    text += node.textContent;
  });
  return text.replace(/\u200B/g, '').trim();
}

function focusStartOfListItem(li) {
  if (!li) return;
  const contentBox = li.querySelector('.list-item-content') || li;

  const walker = document.createTreeWalker(contentBox, NodeFilter.SHOW_TEXT);
  let textNode = walker.nextNode();

  if (!textNode) {
    textNode = document.createTextNode('\u200B');
    contentBox.insertBefore(textNode, contentBox.firstChild);
  }

  const offset = textNode.nodeValue === '\u200B' ? 1 : 0;
  const sel = window.getSelection();
  const range = document.createRange();
  range.setStart(textNode, offset);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

function focusEndOfListItem(li) {
  if (!li) return;
  const target = li.querySelector('.list-item-content') || li;
  const sel = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(target);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

function isCursorAtStartOfListItem(li) {
  const contentBox = li.querySelector('.list-item-content') || li;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;

  const range = sel.getRangeAt(0);
  if (!contentBox.contains(range.startContainer)) return false;

  const beforeRange = document.createRange();
  beforeRange.setStart(contentBox, 0);
  beforeRange.setEnd(range.startContainer, range.startOffset);
  return beforeRange.toString().replace(/\u200B/g, '').length === 0;
}

function convertListItemToParagraph(li) {
  if (!li) return;
  const ul = li.closest('ul.custom-list');
  const contentBox = li.querySelector('.list-item-content');
  const itemHtml = (contentBox ? contentBox.innerHTML : getListItemHtmlWithoutBullet(li))
    .replace(/\u200B/g, '')
    .replace(/^<br\s*\/?>/i, '')
    .trim();

  const p = document.createElement('p');
  p.innerHTML = itemHtml || '<br>';

  if (ul && li.parentElement === ul) {
    const allLis = Array.from(ul.children).filter(el => el.tagName === 'LI');
    const idx = allLis.indexOf(li);
    const afterLis = allLis.slice(idx + 1);

    li.replaceWith(p);

    if (afterLis.length > 0) {
      const nextUl = document.createElement('ul');
      nextUl.className = 'custom-list';
      afterLis.forEach(sub => nextUl.appendChild(sub));
      p.after(nextUl);
    }

    if (ul.querySelectorAll('li').length === 0) {
      ul.remove();
    }
  } else {
    li.replaceWith(p);
  }

  rebindDynamicElements();

  const sel = window.getSelection();
  const range = document.createRange();
  range.setStart(p, 0);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

function deleteSelectedListBullets() {
  const targets = selectedBullets.length > 0
    ? [...selectedBullets]
    : (activeBulletEl ? [activeBulletEl] : []);

  const validTargets = targets.filter(b => b && b.isConnected && editorCanvas.contains(b));
  if (validTargets.length === 0) return false;

  pushUndoState();

  const firstLi = validTargets[0].closest('li');

  validTargets.forEach(bullet => {
    const parentLi = bullet.closest('li');
    const parentUl = parentLi?.closest('ul.custom-list');
    bullet.remove();

    if (parentUl && parentUl.querySelectorAll('.list-bullet-marker').length === 0) {
      const remainingLis = Array.from(parentUl.querySelectorAll('li'));
      remainingLis.forEach(liItem => {
        const contentBox = liItem.querySelector('.list-item-content');
        const html = (contentBox ? contentBox.innerHTML : liItem.innerHTML)
          .replace(/\u200B/g, '')
          .trim();
        const p = document.createElement('p');
        p.innerHTML = html || '<br>';
        if (liItem.style.marginLeft) p.style.marginLeft = liItem.style.marginLeft;
        parentUl.parentNode.insertBefore(p, parentUl);
      });
      parentUl.remove();
    }
  });

  if (bulletPopover) bulletPopover.style.display = 'none';
  clearBulletSelections();
  rebindDynamicElements();
  recordPostActionState();
  scheduleAutoSave();

  if (firstLi && firstLi.isConnected) {
    focusStartOfListItem(firstLi);
  }
  return true;
}

function convertSelectionToCustomList(sym, color = activeListColor) {
  pushUndoState();
  const sel = window.getSelection();

  const ul = document.createElement('ul');
  ul.className = 'custom-list';

  if (sel && sel.rangeCount > 0 && editorCanvas.contains(sel.anchorNode)) {
    const selectedBlocks = collectSelectedParagraphBlocks(sel);

    if (selectedBlocks.length > 1) {
      const firstBlock = selectedBlocks[0];
      selectedBlocks.forEach((blk, idx) => {
        const cleanHtml = blk.tagName === 'LI'
          ? getListItemHtmlWithoutBullet(blk)
          : blk.innerHTML.trim();
        const lvl = parseInt(blk.dataset?.level || '0', 10) || 0;
        const li = createListItemElementFromHtml(formatSequenceMarker(sym, idx), cleanHtml, color, lvl);
        ul.appendChild(li);
      });

      firstBlock.replaceWith(ul);
      for (let i = 1; i < selectedBlocks.length; i++) {
        selectedBlocks[i].remove();
      }
      rebindDynamicElements();
      focusEndOfListItem(ul.lastElementChild);
      recordPostActionState();
      scheduleAutoSave();
      return;
    }

    if (!sel.isCollapsed) {
      const range = sel.getRangeAt(0);
      const singleBlock = selectedBlocks[0];

      if (singleBlock && singleBlock.textContent.trim() === sel.toString().trim()) {
        const cleanHtml = singleBlock.tagName === 'LI'
          ? getListItemHtmlWithoutBullet(singleBlock)
          : singleBlock.innerHTML.trim();
        const lvl = parseInt(singleBlock.dataset?.level || '0', 10) || 0;
        const li = createListItemElementFromHtml(formatSequenceMarker(sym, 0), cleanHtml, color, lvl);
        ul.appendChild(li);
        singleBlock.replaceWith(ul);
        rebindDynamicElements();
        focusEndOfListItem(li);
        recordPostActionState();
        scheduleAutoSave();
        return;
      }

      const rawText = sel.toString();
      const lines = rawText.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
      range.deleteContents();

      if (lines.length === 0) lines.push('');
      lines.forEach((lineText, idx) => {
        const li = createListItemElement(formatSequenceMarker(sym, idx), lineText, color, 0);
        ul.appendChild(li);
      });
      range.insertNode(ul);
      rebindDynamicElements();
      focusEndOfListItem(ul.lastElementChild);
      recordPostActionState();
      scheduleAutoSave();
      return;
    }

    const block = getClosestBlock(sel.anchorNode);
    if (block && block !== editorCanvas && block.tagName === 'LI') {
      const bullet = block.querySelector('.list-bullet-marker');
      if (bullet) {
        bullet.textContent = formatSequenceMarker(sym, 0);
        bullet.style.color = color;
      }
      recordPostActionState();
      scheduleAutoSave();
      return;
    } else if (block && block !== editorCanvas) {
      const cleanHtml = block.innerHTML.trim();
      const li = createListItemElementFromHtml(formatSequenceMarker(sym, 0), cleanHtml, color, 0);
      ul.appendChild(li);
      block.replaceWith(ul);
      rebindDynamicElements();
      focusEndOfListItem(li);
      recordPostActionState();
      scheduleAutoSave();
      return;
    }
  }

  const li = createListItemElement(formatSequenceMarker(sym, 0), '', color, 0);
  ul.appendChild(li);
  insertNodeAtCursor(ul);
  rebindDynamicElements();
  focusStartOfListItem(li);
  recordPostActionState();
  scheduleAutoSave();
}

function handleEnterInsideList(e, li) {
  e.preventDefault();
  e.stopPropagation();
  pushUndoState();

  const bullet = li.querySelector('.list-bullet-marker');
  const contentBox = li.querySelector('.list-item-content');
  const currentSym = bullet ? bullet.textContent.trim() : '•';
  const currentColor = bullet ? (bullet.style.color || activeListColor) : activeListColor;
  const currentLevel = parseInt(li.dataset.level || '0', 10) || 0;
  const itemText = getListItemTextWithoutBullet(li);

  if (itemText === '') {
    convertListItemToParagraph(li);
    recordPostActionState();
    scheduleAutoSave();
    return;
  }

  let trailingHtml = '';
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0 && contentBox) {
    const range = sel.getRangeAt(0);
    if (contentBox.contains(range.endContainer)) {
      const afterRange = range.cloneRange();
      afterRange.selectNodeContents(contentBox);
      afterRange.setStart(range.endContainer, range.endOffset);
      const extracted = afterRange.extractContents();
      const tempDiv = document.createElement('div');
      tempDiv.appendChild(extracted);
      trailingHtml = tempDiv.innerHTML
        .replace(/\u200B/g, '')
        .replace(/<\/(p|div)>/gi, '')
        .replace(/<(p|div)[^>]*>/gi, '')
        .replace(/^(<br\s*\/?>)+|(<br\s*\/?>)+$/gi, '')
        .trim();

      contentBox.innerHTML = contentBox.innerHTML.replace(/\u200B/g, '');
      if (contentBox.textContent.trim().length === 0 && !contentBox.querySelector('img')) {
        contentBox.textContent = '\u200B';
      }
    }
  }

  const nextSym = getNextListMarker(currentSym);
  const newLi = createListItemElementFromHtml(nextSym, trailingHtml, currentColor, currentLevel);
  if (bullet && bullet.style.fontSize) {
    newLi.querySelector('.list-bullet-marker').style.fontSize = bullet.style.fontSize;
  }

  li.after(newLi);
  focusStartOfListItem(newLi);
  normalizeAllBlocksLineHeight();

  recordPostActionState();
  scheduleAutoSave();
}

function tryAutoConvertPrefixToList(e) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;

  const block = getClosestBlock(sel.anchorNode);
  if (!block || block === editorCanvas || block.tagName === 'LI' || block.closest('td, th')) return false;

  const raw = block.textContent.trim();
  const prefixMatch = raw.match(/^(\d+\.|[IVXLCDM]+\.|[a-zA-Z]\.)$/);
  if (!prefixMatch) return false;

  e.preventDefault();
  pushUndoState();
  const sym = prefixMatch[1];
  const ul = document.createElement('ul');
  ul.className = 'custom-list';
  const li = createListItemElement(sym, '', activeListColor, 0);
  ul.appendChild(li);
  block.replaceWith(ul);

  rebindDynamicElements();
  focusStartOfListItem(li);
  recordPostActionState();
  scheduleAutoSave();
  return true;
}

function clearBulletSelections() {
  editorCanvas.querySelectorAll('.bullet-selected').forEach(b => b.classList.remove('bullet-selected'));
  selectedBullets = [];
  activeBulletEl = null;
}

function openBulletEditorForMarker(bulletEl) {
  if (!bulletEl || !bulletPopover) return;

  const parentUl = bulletEl.closest('ul.custom-list');
  const currentLi = bulletEl.closest('li');
  const currentLevel = currentLi ? (parseInt(currentLi.dataset.level || '0', 10) || 0) : 0;

  if (activeBulletEl === bulletEl && selectedBullets.length === 1 && parentUl) {
    const sameLevelBullets = [];
    parentUl.querySelectorAll('li').forEach(itemLi => {
      const itemLvl = parseInt(itemLi.dataset.level || '0', 10) || 0;
      if (itemLvl === currentLevel) {
        const b = itemLi.querySelector('.list-bullet-marker');
        if (b) sameLevelBullets.push(b);
      }
    });
    selectedBullets = sameLevelBullets;
    selectedBullets.forEach(b => b.classList.add('bullet-selected'));
    const titleEl = document.getElementById('bullet-popover-title');
    if (titleEl) titleEl.textContent = `Nível ${currentLevel + 1} (${selectedBullets.length})`;
  } else {
    clearBulletSelections();
    activeBulletEl = bulletEl;
    bulletEl.classList.add('bullet-selected');
    selectedBullets = [bulletEl];
    const titleEl = document.getElementById('bullet-popover-title');
    if (titleEl) titleEl.textContent = 'Editar Símbolo';
  }

  closeAllPopovers();
  const rect = bulletEl.getBoundingClientRect();
  bulletPopover.style.display = 'flex';
  bulletPopover.style.top = Math.min(window.innerHeight - 140, rect.bottom + 4) + 'px';
  bulletPopover.style.left = Math.min(window.innerWidth - 240, Math.max(10, rect.left)) + 'px';

  const colorInp = document.getElementById('bullet-color-input');
  const sizeInp = document.getElementById('bullet-size-input');
  if (colorInp) colorInp.value = rgbToHex(bulletEl.style.color || activeListColor || '#1976d2');
  if (sizeInp) sizeInp.value = parseInt(bulletEl.style.fontSize || '15', 10) || 15;
}

document.getElementById('close-bullet-popover')?.addEventListener('click', () => {
  bulletPopover.style.display = 'none';
  clearBulletSelections();
});

document.querySelectorAll('.bullet-sym-opt').forEach(btn => {
  btn.addEventListener('click', () => {
    const targets = selectedBullets.length > 0 ? selectedBullets : (activeBulletEl ? [activeBulletEl] : []);
    if (targets.length === 0) return;
    pushUndoState();
    const sym = btn.getAttribute('data-sym');
    targets.forEach(b => b.textContent = sym);
    recordPostActionState();
    scheduleAutoSave();
  });
});

document.getElementById('bullet-color-input')?.addEventListener('input', (e) => {
  const targets = selectedBullets.length > 0 ? selectedBullets : (activeBulletEl ? [activeBulletEl] : []);
  if (targets.length === 0) return;
  targets.forEach(b => b.style.color = e.target.value);
  recordPostActionState();
  scheduleAutoSave();
});

document.getElementById('bullet-size-input')?.addEventListener('input', (e) => {
  const targets = selectedBullets.length > 0 ? selectedBullets : (activeBulletEl ? [activeBulletEl] : []);
  if (targets.length === 0) return;
  const px = Math.max(8, Math.min(48, parseInt(e.target.value, 10) || 15)) + 'px';
  targets.forEach(b => b.style.fontSize = px);
  recordPostActionState();
  scheduleAutoSave();
});

/* ==========================================================================
   ÂNCORAS, LINKS E BOTÃO DE RETORNO NO CANTO INFERIOR DIREITO
   ========================================================================== */
const linkEditorModal = document.getElementById('link-editor-modal');
const linkDisplayTextInput = document.getElementById('link-display-text');
const linkTargetUrlInput = document.getElementById('link-target-url');
const linkModalRemoveBtn = document.getElementById('link-modal-remove-btn');

function createAnchorFromSelection() {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !editorCanvas.contains(sel.anchorNode)) {
    restoreSavedSelection();
  }

  const currentSel = window.getSelection();
  if (!currentSel || currentSel.rangeCount === 0 || currentSel.isCollapsed || !editorCanvas.contains(currentSel.anchorNode)) {
    showToast('Selecione o texto onde deseja criar a âncora.');
    return;
  }
  if (!activePageId) {
    showToast('Abra uma página antes de criar uma âncora.');
    return;
  }

  pushUndoState();
  const range = currentSel.getRangeAt(0);
  const anchorId = 'anc_' + Date.now();
  const span = document.createElement('span');
  span.className = 'editor-anchor-target';
  span.id = anchorId;
  span.dataset.anchorId = anchorId;

  try {
    range.surroundContents(span);
  } catch (_) {
    const frag = range.extractContents();
    span.appendChild(frag);
    range.insertNode(span);
  }

  const anchorLinkCode = `#anchor:${activePageId}:${anchorId}`;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(anchorLinkCode).catch(() => {});
  }

  recordPostActionState();
  scheduleAutoSave();
  showToast('Âncora criada e link copiado! Cole onde desejar.');
}

function openLinkEditorModal(existingLinkEl = null) {
  saveCurrentSelection();
  editingLinkElement = existingLinkEl;

  if (existingLinkEl) {
    document.getElementById('link-modal-title').textContent = 'Editar Link';
    linkDisplayTextInput.value = existingLinkEl.textContent;
    linkTargetUrlInput.value = existingLinkEl.getAttribute('data-anchor-href') || existingLinkEl.getAttribute('href') || '';
    linkModalRemoveBtn.style.display = 'inline-block';
  } else {
    document.getElementById('link-modal-title').textContent = 'Inserir Link / Âncora';
    const sel = window.getSelection();
    const selectedText = (sel && sel.rangeCount > 0 && !sel.isCollapsed) ? sel.toString() : '';
    linkDisplayTextInput.value = selectedText;
    linkTargetUrlInput.value = '';
    linkModalRemoveBtn.style.display = 'none';
  }

  linkEditorModal.classList.add('open');
  setTimeout(() => {
    if (!linkDisplayTextInput.value) linkDisplayTextInput.focus();
    else linkTargetUrlInput.focus();
  }, 30);
}

['anchor-btn', 'ft-anchor-btn'].forEach(id => {
  const btn = document.getElementById(id);
  btn?.addEventListener('mousedown', (e) => {
    e.preventDefault();
    saveCurrentSelection();
  });
  btn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    createAnchorFromSelection();
  });
});

['link-btn', 'ft-link-btn'].forEach(id => {
  const btn = document.getElementById(id);
  btn?.addEventListener('mousedown', (e) => {
    e.preventDefault();
    saveCurrentSelection();
  });
  btn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    openLinkEditorModal(null);
  });
});

document.getElementById('link-modal-cancel-btn')?.addEventListener('click', () => {
  linkEditorModal.classList.remove('open');
  editingLinkElement = null;
});

document.getElementById('link-modal-remove-btn')?.addEventListener('click', () => {
  if (editingLinkElement) {
    pushUndoState();
    const textNode = document.createTextNode(editingLinkElement.textContent);
    editingLinkElement.replaceWith(textNode);
    recordPostActionState();
    scheduleAutoSave();
  }
  linkEditorModal.classList.remove('open');
  editingLinkElement = null;
});

document.getElementById('link-modal-save-btn')?.addEventListener('click', () => {
  const displayText = linkDisplayTextInput.value.trim();
  const targetUrl = linkTargetUrlInput.value.trim();
  if (!targetUrl) {
    showToast('Cole o link da âncora ou URL.');
    return;
  }

  pushUndoState();

  if (editingLinkElement) {
    editingLinkElement.textContent = displayText || targetUrl;
    editingLinkElement.setAttribute('data-anchor-href', targetUrl);
    editingLinkElement.setAttribute('href', targetUrl);
  } else {
    restoreSavedSelection();
    const sel = window.getSelection();
    const linkEl = document.createElement('a');
    linkEl.className = 'editor-anchor-link';
    linkEl.setAttribute('data-anchor-href', targetUrl);
    linkEl.setAttribute('href', targetUrl);
    linkEl.textContent = displayText || (sel && !sel.isCollapsed ? sel.toString() : targetUrl);

    if (sel && sel.rangeCount > 0 && editorCanvas.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);
      if (!sel.isCollapsed) range.deleteContents();
      range.insertNode(linkEl);
    } else {
      editorCanvas.appendChild(linkEl);
    }
  }

  linkEditorModal.classList.remove('open');
  editingLinkElement = null;
  recordPostActionState();
  scheduleAutoSave();
});

async function navigateToAnchorLink(href) {
  if (!href) return;

  if (href.startsWith('#anchor:')) {
    const parts = href.split(':');
    const targetPageId = parts[1];
    const targetAnchorId = parts[2];

    const editorContainer = document.getElementById('editor-container');
    anchorReturnState = {
      notebookId: activeNotebookId,
      sectionId: activeSectionId,
      pageId: activePageId,
      scrollTop: editorContainer ? editorContainer.scrollTop : 0
    };

    if (targetPageId && targetPageId !== activePageId) {
      await saveCurrentPageToSupabase();
      const targetPage = pages.find(p => p.id === targetPageId);
      if (!targetPage) {
        showToast('Página da âncora não encontrada.');
        return;
      }
      const targetSec = sections.find(s => s.id === targetPage.section_id);
      if (targetSec) {
        activeSectionId = targetSec.id;
        activeNotebookId = targetSec.notebook_id;
        expandedNotebookIds.add(targetSec.notebook_id);
      }
      activePageId = targetPage.id;
      renderAllNav();
    }

    setTimeout(() => {
      const targetEl = document.getElementById(targetAnchorId) || editorCanvas.querySelector(`[data-anchor-id="${targetAnchorId}"]`);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        targetEl.classList.add('anchor-flash');
        setTimeout(() => targetEl.classList.remove('anchor-flash'), 1800);
        document.getElementById('anchor-return-bar').style.display = 'flex';
      } else {
        showToast('Trecho da âncora não localizado nesta página.');
      }
    }, 80);
  } else {
    window.open(href, '_blank', 'noopener');
  }
}

document.getElementById('anchor-return-btn')?.addEventListener('click', async () => {
  if (!anchorReturnState) return;
  const prev = { ...anchorReturnState };
  anchorReturnState = null;
  document.getElementById('anchor-return-bar').style.display = 'none';

  if (prev.pageId && prev.pageId !== activePageId) {
    await saveCurrentPageToSupabase();
    activeNotebookId = prev.notebookId;
    activeSectionId = prev.sectionId;
    activePageId = prev.pageId;
    if (activeNotebookId) expandedNotebookIds.add(activeNotebookId);
    renderAllNav();
  }

  setTimeout(() => {
    const editorContainer = document.getElementById('editor-container');
    if (editorContainer) {
      editorContainer.scrollTo({ top: prev.scrollTop, behavior: 'smooth' });
    }
  }, 60);
});

document.getElementById('anchor-return-close')?.addEventListener('click', () => {
  document.getElementById('anchor-return-bar').style.display = 'none';
  anchorReturnState = null;
});

/* ==========================================================================
   EDITOR DE TEXTO: PRESERVAÇÃO DE SELEÇÃO, FONTE E TAMANHO (ISOLADO POR PARÁGRAFO)
   ========================================================================== */
function saveCurrentSelection() {
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0 && editorCanvas.contains(sel.anchorNode)) {
    savedSelectionRange = sel.getRangeAt(0).cloneRange();
  } else {
    savedSelectionRange = null;
  }
}

function restoreSavedSelection() {
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0 && !sel.isCollapsed && editorCanvas.contains(sel.anchorNode)) {
    savedSelectionRange = sel.getRangeAt(0).cloneRange();
    return;
  }
  if (!savedSelectionRange) return;
  if (!editorCanvas.contains(savedSelectionRange.startContainer) ||
      !editorCanvas.contains(savedSelectionRange.endContainer)) {
    savedSelectionRange = null;
    return;
  }
  sel.removeAllRanges();
  sel.addRange(savedSelectionRange);
}

function unwrapLegacyFontTags(rootEl) {
  if (!rootEl) return;
  rootEl.querySelectorAll('font').forEach(fontEl => {
    const span = document.createElement('span');
    if (fontEl.color) span.style.color = fontEl.color;
    while (fontEl.firstChild) {
      span.appendChild(fontEl.firstChild);
    }
    fontEl.replaceWith(span);
  });
}

function applyFormatting(callback) {
  pushUndoState();

  if (selectedCells.size > 0) {
    selectedCells.forEach(cell => {
      unwrapLegacyFontTags(cell);
      callback(cell);
      cell.querySelectorAll('*').forEach(child => {
        if (!child.classList.contains('col-resizer') &&
            !child.classList.contains('row-resizer') &&
            !child.classList.contains('table-corner-resizer')) {
          callback(child);
        }
      });
    });
    recordPostActionState();
    scheduleAutoSave();
    return;
  }

  const multiSpans = editorCanvas.querySelectorAll('.ctrl-multi-selected');
  if (multiSpans.length > 0) {
    multiSpans.forEach(span => {
      unwrapLegacyFontTags(span);
      callback(span);
    });
  } else {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed && editorCanvas.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);
      const span = document.createElement('span');
      try {
        range.surroundContents(span);
      } catch (e) {
        const frag = range.extractContents();
        span.appendChild(frag);
        range.insertNode(span);
      }
      unwrapLegacyFontTags(span);
      callback(span);

      sel.removeAllRanges();
      const newRange = document.createRange();
      newRange.selectNodeContents(span);
      sel.addRange(newRange);
      savedSelectionRange = newRange.cloneRange();
    } else if (activeCell && activeTable && activeTable.contains(activeCell)) {
      unwrapLegacyFontTags(activeCell);
      callback(activeCell);
    }
  }
  recordPostActionState();
  scheduleAutoSave();
}

function applyFontFamilyChange(newFontFamily) {
  if (selectedCells.size === 0) restoreSavedSelection();

  applyFormatting(el => {
    el.style.fontFamily = newFontFamily;

    el.querySelectorAll('*').forEach(child => {
      if (!child.classList.contains('col-resizer') &&
          !child.classList.contains('row-resizer') &&
          !child.classList.contains('table-corner-resizer') &&
          !child.classList.contains('list-bullet-marker')) {
        child.style.fontFamily = newFontFamily;
      }
    });
  });
}

function normalizeBlockVerticalSpacing(block, newSizePx) {
  if (!block || block === editorCanvas) return;

  const innerSpansWithFont = Array.from(block.querySelectorAll('[style*="font-size"]'));
  if (innerSpansWithFont.length > 0) {
    const maxFontInBlock = Math.max(
      newSizePx,
      ...innerSpansWithFont.map(s => parseInt(s.style.fontSize, 10) || newSizePx)
    );
    block.style.fontSize = maxFontInBlock + 'px';
  } else {
    block.style.fontSize = newSizePx + 'px';
  }

  const targetLH = block.dataset.lineSpacing !== undefined
    ? (parseFloat(block.style.fontSize) + parseFloat(block.dataset.lineSpacing)) + 'px'
    : '1.35';
  block.style.lineHeight = targetLH;

  block.querySelectorAll('span, b, strong, i, em, u, a').forEach(inlineEl => {
    if (!inlineEl.classList.contains('list-bullet-marker')) {
      inlineEl.style.lineHeight = targetLH;
    }
  });
}

function applyFontSizeChange(newSizePx) {
  const size = Math.max(5, Math.min(120, parseInt(newSizePx, 10) || 15));
  document.getElementById('font-size-input').value = size;
  document.getElementById('ft-font-size-input').value = size;

  if (selectedCells.size === 0) restoreSavedSelection();

  applyFormatting(el => {
    el.style.fontSize = size + 'px';
    el.style.lineHeight = '1.35';

    el.querySelectorAll('*').forEach(child => {
      if (!child.classList.contains('col-resizer') &&
          !child.classList.contains('row-resizer') &&
          !child.classList.contains('table-corner-resizer') &&
          !child.classList.contains('list-bullet-marker')) {
        child.style.fontSize = size + 'px';
        child.style.lineHeight = '1.35';
      }
    });

    const parentBlock = getClosestBlock(el);
    normalizeBlockVerticalSpacing(parentBlock, size);
  });
}

const fontSizeInput = document.getElementById('font-size-input');
fontSizeInput?.addEventListener('mousedown', saveCurrentSelection);
fontSizeInput?.addEventListener('change', () => applyFontSizeChange(fontSizeInput.value));
fontSizeInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); applyFontSizeChange(fontSizeInput.value); }
});

document.getElementById('font-dec-btn')?.addEventListener('mousedown', saveCurrentSelection);
document.getElementById('font-dec-btn')?.addEventListener('click', () => {
  applyFontSizeChange((parseInt(fontSizeInput.value, 10) || 15) - 1);
});

document.getElementById('font-inc-btn')?.addEventListener('mousedown', saveCurrentSelection);
document.getElementById('font-inc-btn')?.addEventListener('click', () => {
  applyFontSizeChange((parseInt(fontSizeInput.value, 10) || 15) + 1);
});

const ftFontSizeInput = document.getElementById('ft-font-size-input');
ftFontSizeInput?.addEventListener('mousedown', saveCurrentSelection);
ftFontSizeInput?.addEventListener('change', () => applyFontSizeChange(ftFontSizeInput.value));
ftFontSizeInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); applyFontSizeChange(ftFontSizeInput.value); }
});

document.getElementById('ft-font-dec-btn')?.addEventListener('mousedown', saveCurrentSelection);
document.getElementById('ft-font-dec-btn')?.addEventListener('click', () => {
  applyFontSizeChange((parseInt(ftFontSizeInput.value, 10) || 15) - 1);
});

document.getElementById('ft-font-inc-btn')?.addEventListener('mousedown', saveCurrentSelection);
document.getElementById('ft-font-inc-btn')?.addEventListener('click', () => {
  applyFontSizeChange((parseInt(ftFontSizeInput.value, 10) || 15) + 1);
});

function executeBasicTextCommand(cmd) {
  if (selectedCells.size > 0) {
    pushUndoState();
    selectedCells.forEach(cell => {
      if (cmd === 'bold') cell.style.fontWeight = cell.style.fontWeight === 'bold' ? 'normal' : 'bold';
      if (cmd === 'italic') cell.style.fontStyle = cell.style.fontStyle === 'italic' ? 'normal' : 'italic';
      if (cmd === 'underline') cell.style.textDecoration = cell.style.textDecoration === 'underline' ? 'none' : 'underline';
    });
    recordPostActionState();
    scheduleAutoSave();
    return;
  }

  const multiSpans = editorCanvas.querySelectorAll('.ctrl-multi-selected');
  if (multiSpans.length > 0) {
    pushUndoState();
    multiSpans.forEach(sp => {
      if (cmd === 'bold') sp.style.fontWeight = sp.style.fontWeight === 'bold' ? 'normal' : 'bold';
      if (cmd === 'italic') sp.style.fontStyle = sp.style.fontStyle === 'italic' ? 'normal' : 'italic';
      if (cmd === 'underline') sp.style.textDecoration = sp.style.textDecoration === 'underline' ? 'none' : 'underline';
    });
  } else {
    pushUndoState();
    document.execCommand(cmd, false, null);
  }
  recordPostActionState();
  scheduleAutoSave();
}

document.querySelectorAll('[data-cmd]').forEach(btn => {
  btn.addEventListener('click', () => {
    executeBasicTextCommand(btn.getAttribute('data-cmd'));
  });
});

const fontFamilySelect = document.getElementById('font-family-select');
fontFamilySelect?.addEventListener('mousedown', saveCurrentSelection);
fontFamilySelect?.addEventListener('change', (e) => {
  applyFontFamilyChange(e.target.value);
});

function toggleTextCase() {
  if (selectedCells.size > 0) {
    pushUndoState();
    selectedCells.forEach(cell => {
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const cur = node.nodeValue;
        const isUpper = cur === cur.toUpperCase() && cur !== cur.toLowerCase();
        node.nodeValue = isUpper ? cur.toLowerCase() : cur.toUpperCase();
      }
    });
    recordPostActionState();
    scheduleAutoSave();
    return;
  }

  applyFormatting(el => {
    const current = el.textContent;
    const isUpper = current === current.toUpperCase() && current !== current.toLowerCase();
    el.textContent = isUpper ? current.toLowerCase() : current.toUpperCase();
  });
}
document.getElementById('case-toggle-btn')?.addEventListener('click', toggleTextCase);
document.getElementById('ft-case-btn')?.addEventListener('click', toggleTextCase);

const formatPainterBtn = document.getElementById('format-painter-btn');
formatPainterBtn?.addEventListener('click', () => {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const node = sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode;
  const cs = window.getComputedStyle(node);
  copiedFormat = {
    fontFamily: cs.fontFamily,
    fontSize: cs.fontSize,
    lineHeight: cs.lineHeight,
    fontWeight: cs.fontWeight,
    fontStyle: cs.fontStyle,
    textDecoration: cs.textDecorationLine,
    color: cs.color,
    backgroundColor: cs.backgroundColor
  };
  formatPainterBtn.classList.add('active');
});

editorCanvas.addEventListener('mouseup', (e) => {
  saveCurrentSelection();

  const sel = window.getSelection();
  if (sel && sel.anchorNode) {
    const node = sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode;
    const currentSize = parseInt(window.getComputedStyle(node).fontSize, 10);
    if (!isNaN(currentSize)) {
      if (fontSizeInput) fontSizeInput.value = currentSize;
      if (ftFontSizeInput) ftFontSizeInput.value = currentSize;
    }
  }

  if (copiedFormat) {
    applyFormatting(el => Object.assign(el.style, copiedFormat));
    copiedFormat = null;
    formatPainterBtn?.classList.remove('active');
    return;
  }

  if ((e.ctrlKey || e.metaKey) && !e.target.closest('.editor-table')) {
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
      const range = sel.getRangeAt(0);
      const span = document.createElement('span');
      span.className = 'ctrl-multi-selected';
      try {
        range.surroundContents(span);
      } catch (_) {
        const frag = range.extractContents();
        span.appendChild(frag);
        range.insertNode(span);
      }
      sel.removeAllRanges();
    }
  } else if (!e.target.closest('.floating-menu')) {
    editorCanvas.querySelectorAll('.ctrl-multi-selected').forEach(sp => sp.classList.remove('ctrl-multi-selected'));
  }
  updateFloatingTextMenu();
});

editorCanvas.addEventListener('click', (e) => {
  const linkEl = e.target.closest('.editor-anchor-link');
  if (linkEl) {
    e.preventDefault();
    e.stopPropagation();
    if (e.altKey) {
      openLinkEditorModal(linkEl);
    } else {
      const href = linkEl.getAttribute('data-anchor-href') || linkEl.getAttribute('href');
      navigateToAnchorLink(href);
    }
  }
});

/* ==========================================================================
   ALINHAMENTO E RECUO / HIERARQUIA DE LISTA (TAB / SHIFT+TAB)
   ========================================================================== */
function applyAlignment(align) {
  pushUndoState();

  if (selectedCells.size > 0) {
    selectedCells.forEach(cell => cell.style.textAlign = align);
    recordPostActionState();
    scheduleAutoSave();
    return;
  }

  const sel = window.getSelection();
  if (sel && sel.anchorNode) {
    const blocks = collectSelectedParagraphBlocks(sel);
    if (blocks.length > 0) {
      blocks.forEach(block => {
        block.style.textAlign = align;
        if (align === 'center') { block.style.marginLeft = 'auto'; block.style.marginRight = 'auto'; }
        else if (align === 'right') { block.style.marginLeft = 'auto'; block.style.marginRight = '0'; }
        else if (block.tagName !== 'LI') { block.style.marginLeft = '0'; block.style.marginRight = 'auto'; }
      });
    } else {
      document.execCommand('justify' + align.charAt(0).toUpperCase() + align.slice(1));
    }
  }
  recordPostActionState();
  scheduleAutoSave();
}

document.querySelectorAll('[data-align]').forEach(btn => {
  btn.addEventListener('click', () => {
    applyAlignment(btn.getAttribute('data-align'));
  });
});

function adjustCalloutIndent(calloutBox, deltaPx) {
  if (!calloutBox) return;
  const stepPx = 28;
  const currentIndent = parseInt(calloutBox.dataset.indent || '0', 10) || 0;
  const deltaSteps = deltaPx > 0 ? 1 : -1;
  const nextIndent = Math.max(0, Math.min(10, currentIndent + deltaSteps));

  calloutBox.dataset.indent = String(nextIndent);
  calloutBox.style.marginLeft = nextIndent === 0 ? '0px' : `${nextIndent * stepPx}px`;
  calloutBox.style.marginRight = 'auto';

  const indentPx = nextIndent * stepPx;
  calloutBox.style.maxWidth = indentPx > 0 ? `calc(100% - ${indentPx}px)` : '100%';
}

function adjustParagraphIndent(deltaPx) {
  pushUndoState();

  const selectedCallout = editorCanvas.querySelector('.callout-box.selected');
  if (selectedCallout) {
    adjustCalloutIndent(selectedCallout, deltaPx);
    showCalloutMenu(selectedCallout);
    recordPostActionState();
    scheduleAutoSave();
    return;
  }

  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;

  const targetBlocks = collectSelectedParagraphBlocks(sel);
  if (targetBlocks.length === 0) {
    const singleBlock = getClosestBlock(sel.anchorNode);
    if (singleBlock && singleBlock !== editorCanvas) targetBlocks.push(singleBlock);
  }

  targetBlocks.forEach(block => {
    if (block.tagName === 'LI' && block.closest('ul.custom-list')) {
      const curLevel = parseInt(block.dataset.level || '0', 10) || 0;
      const step = deltaPx > 0 ? 1 : -1;
      const newLevel = Math.max(0, Math.min(8, curLevel + step));
      block.dataset.level = String(newLevel);
      block.style.marginLeft = (newLevel * 28) + 'px';
    } else {
      const currentMargin = parseInt(block.style.marginLeft || '0', 10);
      block.style.marginLeft = Math.max(0, currentMargin + deltaPx) + 'px';
    }
  });

  recordPostActionState();
  scheduleAutoSave();
}

document.getElementById('indent-btn')?.addEventListener('click', () => adjustParagraphIndent(28));
document.getElementById('outdent-btn')?.addEventListener('click', () => adjustParagraphIndent(-28));

/* ==========================================================================
   ATALHOS DE TECLADO CONFIGURÁVEIS + TECLAS DO EDITOR
   ========================================================================== */
const shortcutsModal = document.getElementById('shortcuts-modal');
const shortcutsListEl = document.getElementById('shortcuts-list');

function normalizeKeyEventToShortcut(e) {
  const parts = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');

  const ignoreKeys = ['Control', 'Alt', 'Shift', 'Meta'];
  if (ignoreKeys.includes(e.key)) return null;

  const keyName = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  parts.push(keyName);
  return parts.join('+');
}

function renderShortcutsModalList(draftShortcuts) {
  if (!shortcutsListEl) return;
  shortcutsListEl.innerHTML = '';
  Object.keys(SHORTCUT_LABELS).forEach(actionKey => {
    const row = document.createElement('div');
    row.className = 'shortcut-row';

    const labelSpan = document.createElement('span');
    labelSpan.className = 'shortcut-action-name';
    labelSpan.textContent = SHORTCUT_LABELS[actionKey];

    const input = document.createElement('input');
    input.type = 'text';
    input.readOnly = true;
    input.className = 'shortcut-key-input';
    input.dataset.action = actionKey;
    input.value = draftShortcuts[actionKey] || '';
    input.placeholder = 'Pressione teclas...';

    input.addEventListener('keydown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Backspace' || e.key === 'Delete') {
        input.value = '';
        return;
      }
      const combo = normalizeKeyEventToShortcut(e);
      if (combo) input.value = combo;
    });

    row.appendChild(labelSpan);
    row.appendChild(input);
    shortcutsListEl.appendChild(row);
  });
}

document.getElementById('shortcuts-btn')?.addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  closeAllPopovers();
  renderShortcutsModalList({ ...userShortcuts });
  shortcutsModal.classList.add('open');
});

document.getElementById('reset-shortcuts-btn')?.addEventListener('click', () => {
  renderShortcutsModalList({ ...DEFAULT_SHORTCUTS });
});

document.getElementById('shortcuts-modal-cancel-btn')?.addEventListener('click', () => {
  shortcutsModal.classList.remove('open');
});

document.getElementById('shortcuts-modal-save-btn')?.addEventListener('click', async () => {
  const updated = {};
  shortcutsListEl.querySelectorAll('.shortcut-key-input').forEach(inp => {
    updated[inp.dataset.action] = inp.value.trim();
  });
  userShortcuts = { ...DEFAULT_SHORTCUTS, ...updated };
  shortcutsModal.classList.remove('open');

  if (currentUser) {
    setSyncStatus('saving', 'Salvando atalhos...');
    const { data: existingRows } = await sb
      .from('user_presets')
      .select('id')
      .eq('user_id', currentUser.id)
      .eq('name', '__SYS_SHORTCUTS__');

    const targetId = shortcutsRowId || existingRows?.[0]?.id;

    if (targetId) {
      await sb.from('user_presets')
        .update({ style_json: { shortcuts: userShortcuts } })
        .eq('id', targetId);
      shortcutsRowId = targetId;
    } else {
      const { data } = await sb.from('user_presets')
        .insert({
          user_id: currentUser.id,
          name: '__SYS_SHORTCUTS__',
          style_json: { shortcuts: userShortcuts }
        })
        .select().single();
      if (data) shortcutsRowId = data.id;
    }
    setSyncStatus('', 'Sincronizado');
  }
  showToast('Atalhos salvos permanentemente na sua conta!');
});

function executeShortcutAction(action) {
  switch (action) {
    case 'bold': executeBasicTextCommand('bold'); break;
    case 'italic': executeBasicTextCommand('italic'); break;
    case 'underline': executeBasicTextCommand('underline'); break;
    case 'textColor': openColorPalettePopover('text', null); break;
    case 'highlight': openColorPalettePopover('highlight', null); break;
    case 'alignLeft': applyAlignment('left'); break;
    case 'alignCenter': applyAlignment('center'); break;
    case 'alignRight': applyAlignment('right'); break;
    case 'alignJustify': applyAlignment('justify'); break;
    case 'toggleList': convertSelectionToCustomList('•', activeListColor); break;
    case 'createAnchor': createAnchorFromSelection(); break;
    case 'insertLink': openLinkEditorModal(null); break;
  }
}

function isCaretOnLastLineOfCallout(calloutContainer, range) {
  if (!calloutContainer || !range || !range.collapsed) return false;

  const afterRange = range.cloneRange();
  afterRange.selectNodeContents(calloutContainer);
  afterRange.setStart(range.endContainer, range.endOffset);

  const remainingText = afterRange.toString().replace(/[\u200B-\u200D\uFEFF\s\n\r]/g, '');
  if (remainingText.length === 0) return true;

  const caretRects = range.getClientRects();
  const caretRect = caretRects.length ? caretRects[caretRects.length - 1] : range.getBoundingClientRect();

  const endRange = document.createRange();
  endRange.selectNodeContents(calloutContainer);
  endRange.collapse(false);
  const endRects = endRange.getClientRects();
  const endRect = endRects.length ? endRects[endRects.length - 1] : endRange.getBoundingClientRect();

  if (caretRect.bottom > 0 && endRect.bottom > 0) {
    return Math.abs(endRect.bottom - caretRect.bottom) < 6;
  }

  return false;
}

editorCanvas.addEventListener('keydown', (e) => {
  const pressedCombo = normalizeKeyEventToShortcut(e);
  if (pressedCombo) {
    const matchedAction = Object.keys(userShortcuts).find(
      act => userShortcuts[act] && userShortcuts[act].toLowerCase() === pressedCombo.toLowerCase()
    );
    if (matchedAction) {
      e.preventDefault();
      executeShortcutAction(matchedAction);
      return;
    }
  }

  // Seta para baixo na última linha do marcador: cria parágrafo em branco logo após o marcador (separando marcadores colados)
  if (e.key === 'ArrowDown' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
    const selectedCallout = editorCanvas.querySelector('.callout-box.selected');
    const sel = window.getSelection();
    const anchorEl = sel && sel.rangeCount > 0
      ? (sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode)
      : null;
    const activeCallout = anchorEl?.closest('.callout-box') || selectedCallout;

    if (activeCallout && editorCanvas.contains(activeCallout)) {
      const contentContainer = activeCallout.querySelector('.callout-content') || activeCallout;
      const shouldInsertBreak =
        !sel ||
        !sel.rangeCount ||
        !contentContainer.contains(sel.anchorNode) ||
        isCaretOnLastLineOfCallout(contentContainer, sel.getRangeAt(0));

      if (shouldInsertBreak) {
        e.preventDefault();
        e.stopImmediatePropagation();
        pushUndoState();

        const newLine = document.createElement('p');
        newLine.innerHTML = '<br>';
        activeCallout.insertAdjacentElement('afterend', newLine);

        clearCalloutSelections();

        const outRange = document.createRange();
        outRange.setStart(newLine, 0);
        outRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(outRange);

        recordPostActionState();
        scheduleAutoSave();
        return;
      }
    }
  }

  // TAB / SHIFT+TAB no marcador selecionado (clique no canto/borda)
  const selectedCallout = editorCanvas.querySelector('.callout-box.selected');
  if (selectedCallout && e.key === 'Tab') {
    e.preventDefault();
    e.stopPropagation();
    pushUndoState();
    adjustCalloutIndent(selectedCallout, e.shiftKey ? -28 : 28);
    showCalloutMenu(selectedCallout);
    recordPostActionState();
    scheduleAutoSave();
    return;
  }

  if ((e.key === 'Backspace' || e.key === 'Delete') && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
    if (selectedBullets.length > 0 || activeBulletEl) {
      e.preventDefault();
      e.stopPropagation();
      deleteSelectedListBullets();
      return;
    }
  }

  if (e.key === 'Backspace' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && sel.isCollapsed && sel.anchorNode) {
      const li = (sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode)?.closest('li');
      if (li && editorCanvas.contains(li) && li.closest('ul.custom-list')) {
        if (getListItemTextWithoutBullet(li) === '' || isCursorAtStartOfListItem(li)) {
          e.preventDefault();
          pushUndoState();
          convertListItemToParagraph(li);
          recordPostActionState();
          scheduleAutoSave();
          return;
        }
      }
    }
  }

  const sel = window.getSelection();
  const anchorEl = sel && sel.rangeCount > 0
    ? (sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode)
    : null;
  const activeCallout = anchorEl?.closest('.callout-box');

  if (e.key === 'Enter' && !e.shiftKey) {
    if (anchorEl) {
      const li = anchorEl.closest('li');
      if (li && editorCanvas.contains(li) && li.closest('ul.custom-list')) {
        handleEnterInsideList(e, li);
        return;
      }

      // Garante quebra de linha limpa dentro do marcador sem duplicar o box
      if (activeCallout && editorCanvas.contains(activeCallout)) {
        e.preventDefault();
        e.stopPropagation();
        pushUndoState();
        document.execCommand('insertLineBreak');
        recordPostActionState();
        scheduleAutoSave();
        return;
      }
    }
  }

  if (e.key === ' ') {
    if (tryAutoConvertPrefixToList(e)) return;
  }

  if (e.key === 'Tab') {
    e.preventDefault();
    adjustParagraphIndent(e.shiftKey ? -28 : 28);
  } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    performUndo();
  }
});

// Tab / Shift+Tab global quando o marcador está selecionado mesmo se o foco do teclado estiver fora do texto
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  const activeTag = document.activeElement?.tagName;
  if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;

  const selectedCallout = editorCanvas.querySelector('.callout-box.selected');
  if (selectedCallout && document.activeElement !== editorCanvas && !editorCanvas.contains(document.activeElement)) {
    e.preventDefault();
    e.stopPropagation();
    pushUndoState();
    adjustCalloutIndent(selectedCallout, e.shiftKey ? -28 : 28);
    showCalloutMenu(selectedCallout);
    recordPostActionState();
    scheduleAutoSave();
  }
}, true);

/* ==========================================================================
   TABELAS: MINI-GRADE INTERATIVA 10x10, ALINHAMENTO, MESCLAGEM E REDIMENSIONAMENTO
   ========================================================================== */
const tableGridPopover = document.getElementById('table-grid-popover');
const tableSizeGrid = document.getElementById('table-size-grid');
const tableGridLabel = document.getElementById('table-grid-label');

function buildTableSizeGrid() {
  if (!tableSizeGrid) return;
  tableSizeGrid.innerHTML = '';
  const maxRows = 10;
  const maxCols = 10;

  for (let r = 1; r <= maxRows; r++) {
    for (let c = 1; c <= maxCols; c++) {
      const cell = document.createElement('div');
      cell.className = 'table-grid-cell';
      cell.dataset.row = r;
      cell.dataset.col = c;

      cell.addEventListener('mouseenter', () => {
        if (tableGridLabel) tableGridLabel.textContent = `Inserir Tabela: ${r} × ${c}`;
        tableSizeGrid.querySelectorAll('.table-grid-cell').forEach(el => {
          const er = parseInt(el.dataset.row, 10);
          const ec = parseInt(el.dataset.col, 10);
          el.classList.toggle('highlighted', er <= r && ec <= c);
        });
      });

      cell.addEventListener('mousedown', (e) => e.preventDefault());
      cell.addEventListener('click', (e) => {
        e.stopPropagation();
        tableGridPopover.style.display = 'none';
        restoreSavedSelection();
        insertTableWithDimensions(r, c);
      });

      tableSizeGrid.appendChild(cell);
    }
  }
}

document.getElementById('insert-table-btn')?.addEventListener('mousedown', (e) => {
  e.preventDefault();
  saveCurrentSelection();
});

document.getElementById('insert-table-btn')?.addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (tableSizeGrid && tableSizeGrid.children.length === 0) {
    buildTableSizeGrid();
  }
  if (tableGridLabel) tableGridLabel.textContent = 'Inserir Tabela: 0 × 0';
  tableSizeGrid?.querySelectorAll('.table-grid-cell').forEach(el => el.classList.remove('highlighted'));
  positionPopoverBelow(tableGridPopover, e.currentTarget);
});

document.getElementById('close-table-grid-popover')?.addEventListener('click', () => {
  tableGridPopover.style.display = 'none';
});

function insertTableWithDimensions(rows, cols) {
  pushUndoState();
  const table = document.createElement('table');
  table.className = 'editor-table align-left';
  const tbody = document.createElement('tbody');

  for (let r = 0; r < rows; r++) {
    const tr = document.createElement('tr');
    for (let c = 0; c < cols; c++) {
      const td = document.createElement('td');
      td.style.width = '140px';
      td.innerHTML = '<br>';
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  insertNodeAtCursor(table);
  const pAfter = document.createElement('p');
  pAfter.innerHTML = '<br>';
  table.after(pAfter);

  rebindDynamicElements();
  recordPostActionState();
  scheduleAutoSave();
}

function getLogicalColCount(table) {
  let maxCols = 0;
  Array.from(table.rows).forEach(row => {
    let count = 0;
    Array.from(row.cells).forEach(c => count += (c.colSpan || 1));
    if (count > maxCols) maxCols = count;
  });
  return maxCols;
}

function setupTableInteractions(table) {
  table.querySelectorAll('.col-resizer, .row-resizer, .table-corner-resizer').forEach(el => el.remove());

  table.style.position = 'relative';

  table.querySelectorAll('td, th').forEach(cell => {
    cell.style.position = 'relative';

    const colResizer = document.createElement('div');
    colResizer.className = 'col-resizer';
    colResizer.contentEditable = 'false';
    cell.appendChild(colResizer);

    colResizer.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      pushUndoState();
      const startX = e.clientX;
      const startWidth = cell.offsetWidth;
      const colIndex = cell.cellIndex;

      function onMouseMove(moveEvent) {
        const newWidth = Math.max(40, startWidth + (moveEvent.clientX - startX));
        Array.from(table.rows).forEach(row => {
          const target = row.cells[colIndex];
          if (target && (target.colSpan || 1) === (cell.colSpan || 1)) {
            target.style.width = newWidth + 'px';
            target.style.minWidth = newWidth + 'px';
          }
        });
      }
      function onMouseUp() {
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        recordPostActionState();
        scheduleAutoSave();
      }
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    });

    const rowResizer = document.createElement('div');
    rowResizer.className = 'row-resizer';
    rowResizer.contentEditable = 'false';
    cell.appendChild(rowResizer);

    rowResizer.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      pushUndoState();
      const startY = e.clientY;
      const row = cell.parentElement;
      const startHeight = row.offsetHeight;

      function onMouseMove(moveEvent) {
        const newHeight = Math.max(28, startHeight + (moveEvent.clientY - startY));
        row.style.height = newHeight + 'px';
        Array.from(row.cells).forEach(c => {
          if ((c.rowSpan || 1) === 1) c.style.height = newHeight + 'px';
        });
      }
      function onMouseUp() {
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        recordPostActionState();
        scheduleAutoSave();
      }
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    });
  });

  ['nw', 'ne', 'sw', 'se'].forEach(corner => {
    const cornerHandle = document.createElement('div');
    cornerHandle.className = `table-corner-resizer ${corner}`;
    cornerHandle.contentEditable = 'false';
    cornerHandle.title = 'Arraste para redimensionar a tabela';
    table.appendChild(cornerHandle);

    cornerHandle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      pushUndoState();

      const startX = e.clientX;
      const startY = e.clientY;
      const startTableWidth = table.offsetWidth;
      const startTableHeight = table.offsetHeight;

      const isLeft = corner === 'nw' || corner === 'sw';
      const isTop = corner === 'nw' || corner === 'ne';

      const cellInitialWidths = new Map();
      table.querySelectorAll('td, th').forEach(c => cellInitialWidths.set(c, c.offsetWidth));
      const initialRowHeights = Array.from(table.rows).map(r => r.offsetHeight);

      function onMouseMove(moveEvent) {
        const deltaX = isLeft ? (startX - moveEvent.clientX) : (moveEvent.clientX - startX);
        const deltaY = isTop ? (startY - moveEvent.clientY) : (moveEvent.clientY - startY);

        const newTotalWidth = Math.max(120, startTableWidth + deltaX);
        const newTotalHeight = Math.max(40, startTableHeight + deltaY);

        const scaleX = newTotalWidth / startTableWidth;
        const scaleY = newTotalHeight / startTableHeight;

        table.style.width = newTotalWidth + 'px';

        Array.from(table.rows).forEach((row, rIdx) => {
          const newRowH = Math.max(26, Math.round(initialRowHeights[rIdx] * scaleY));
          row.style.height = newRowH + 'px';
          Array.from(row.cells).forEach(c => {
            const baseW = cellInitialWidths.get(c) || 100;
            const newColW = Math.max(36, Math.round(baseW * scaleX));
            c.style.width = newColW + 'px';
            c.style.minWidth = newColW + 'px';
            if ((c.rowSpan || 1) === 1) c.style.height = newRowH + 'px';
          });
        });
      }

      function onMouseUp() {
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        recordPostActionState();
        scheduleAutoSave();
      }

      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    });
  });
}

editorCanvas.addEventListener('mousedown', (e) => {
  const cell = e.target.closest('td, th');
  const table = e.target.closest('.editor-table');

  if (table && cell) {
    activeTable = table;
    activeCell = cell;
    showTableMenu(table);

    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      isDraggingCells = true;
      toggleCellSelection(cell);
    } else {
      clearCellSelections();
    }
  } else if (!e.target.closest('#floating-table-menu') && !e.target.closest('#top-toolbar')) {
    document.getElementById('floating-table-menu').style.display = 'none';
    clearCellSelections();
  }
});

editorCanvas.addEventListener('mouseover', (e) => {
  if (isDraggingCells && (e.ctrlKey || e.metaKey)) {
    const cell = e.target.closest('td, th');
    if (cell && activeTable && activeTable.contains(cell)) {
      cell.classList.add('cell-selected');
      selectedCells.add(cell);
    }
  }
});

document.addEventListener('mouseup', () => { isDraggingCells = false; });

function toggleCellSelection(cell) {
  if (cell.classList.contains('cell-selected')) {
    cell.classList.remove('cell-selected');
    selectedCells.delete(cell);
  } else {
    cell.classList.add('cell-selected');
    selectedCells.add(cell);
  }
}

function clearCellSelections() {
  editorCanvas.querySelectorAll('.cell-selected').forEach(c => c.classList.remove('cell-selected'));
  selectedCells.clear();
}

function showTableMenu(table) {
  const menu = document.getElementById('floating-table-menu');
  const rect = table.getBoundingClientRect();
  menu.style.display = 'flex';
  menu.style.top = Math.max(50, rect.top - 44) + 'px';
  menu.style.left = Math.max(16, rect.left) + 'px';
}

function setActiveTableAlignment(align) {
  if (!activeTable) return;
  pushUndoState();
  activeTable.classList.remove('align-left', 'align-center', 'align-right');
  activeTable.classList.add('align-' + align);
  recordPostActionState();
  scheduleAutoSave();
}

document.getElementById('tbl-align-left')?.addEventListener('click', () => setActiveTableAlignment('left'));
document.getElementById('tbl-align-center')?.addEventListener('click', () => setActiveTableAlignment('center'));
document.getElementById('tbl-align-right')?.addEventListener('click', () => setActiveTableAlignment('right'));

document.getElementById('tbl-add-row-above')?.addEventListener('click', () => {
  if (!activeTable || !activeCell) return;
  pushUndoState();
  const rowIdx = activeCell.parentElement.rowIndex;
  const newRow = activeTable.insertRow(rowIdx);
  const colCount = getLogicalColCount(activeTable);
  for (let i = 0; i < colCount; i++) {
    const td = newRow.insertCell(i);
    td.style.width = '140px';
    td.innerHTML = '<br>';
  }
  setupTableInteractions(activeTable);
  recordPostActionState();
  scheduleAutoSave();
});

document.getElementById('tbl-add-row-below')?.addEventListener('click', () => {
  if (!activeTable || !activeCell) return;
  pushUndoState();
  const rowIdx = activeCell.parentElement.rowIndex;
  const newRow = activeTable.insertRow(rowIdx + 1);
  const colCount = getLogicalColCount(activeTable);
  for (let i = 0; i < colCount; i++) {
    const td = newRow.insertCell(i);
    td.style.width = '140px';
    td.innerHTML = '<br>';
  }
  setupTableInteractions(activeTable);
  recordPostActionState();
  scheduleAutoSave();
});

document.getElementById('tbl-add-col-left')?.addEventListener('click', () => {
  if (!activeTable || !activeCell) return;
  pushUndoState();
  const colIdx = activeCell.cellIndex;
  Array.from(activeTable.rows).forEach(row => {
    const safeIdx = Math.min(colIdx, row.cells.length);
    const td = row.insertCell(safeIdx);
    td.style.width = '140px';
    td.innerHTML = '<br>';
  });
  setupTableInteractions(activeTable);
  recordPostActionState();
  scheduleAutoSave();
});

document.getElementById('tbl-add-col-right')?.addEventListener('click', () => {
  if (!activeTable || !activeCell) return;
  pushUndoState();
  const colIdx = activeCell.cellIndex;
  Array.from(activeTable.rows).forEach(row => {
    const safeIdx = Math.min(colIdx + 1, row.cells.length);
    const td = row.insertCell(safeIdx);
    td.style.width = '140px';
    td.innerHTML = '<br>';
  });
  setupTableInteractions(activeTable);
  recordPostActionState();
  scheduleAutoSave();
});

document.getElementById('tbl-del-row')?.addEventListener('click', () => {
  if (!activeTable || !activeCell) return;
  pushUndoState();
  if (activeTable.rows.length > 1) activeTable.deleteRow(activeCell.parentElement.rowIndex);
  else { activeTable.remove(); document.getElementById('floating-table-menu').style.display = 'none'; }
  recordPostActionState();
  scheduleAutoSave();
});

document.getElementById('tbl-del-col')?.addEventListener('click', () => {
  if (!activeTable || !activeCell) return;
  pushUndoState();
  const colIdx = activeCell.cellIndex;
  if (getLogicalColCount(activeTable) > 1) {
    Array.from(activeTable.rows).forEach(row => {
      if (row.cells[colIdx]) {
        if ((row.cells[colIdx].colSpan || 1) > 1) {
          row.cells[colIdx].colSpan -= 1;
        } else {
          row.deleteCell(colIdx);
        }
      }
    });
  } else {
    activeTable.remove();
    document.getElementById('floating-table-menu').style.display = 'none';
  }
  recordPostActionState();
  scheduleAutoSave();
});

document.getElementById('tbl-merge-cells')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!activeTable || selectedCells.size < 2) {
    showToast('Segure Ctrl e clique em 2 ou mais células para mesclar.');
    return;
  }

  const cellsArr = Array.from(selectedCells).filter(c => activeTable.contains(c));
  if (cellsArr.length < 2) return;

  const grid = [];
  const cellCoords = new Map();

  Array.from(activeTable.rows).forEach((row, rIdx) => {
    if (!grid[rIdx]) grid[rIdx] = [];
    let cCursor = 0;

    Array.from(row.cells).forEach(cell => {
      while (grid[rIdx][cCursor]) cCursor++;
      const rSpan = cell.rowSpan || 1;
      const cSpan = cell.colSpan || 1;

      cellCoords.set(cell, {
        r1: rIdx,
        c1: cCursor,
        r2: rIdx + rSpan - 1,
        c2: cCursor + cSpan - 1
      });

      for (let r = rIdx; r < rIdx + rSpan; r++) {
        if (!grid[r]) grid[r] = [];
        for (let c = cCursor; c < cCursor + cSpan; c++) {
          grid[r][c] = cell;
        }
      }
      cCursor += cSpan;
    });
  });

  let minR = Infinity, maxR = -1, minC = Infinity, maxC = -1;
  cellsArr.forEach(cell => {
    const pos = cellCoords.get(cell);
    if (!pos) return;
    minR = Math.min(minR, pos.r1);
    maxR = Math.max(maxR, pos.r2);
    minC = Math.min(minC, pos.c1);
    maxC = Math.max(maxC, pos.c2);
  });

  const rectCells = new Set();
  for (let r = minR; r <= maxR; r++) {
    for (let c = minC; c <= maxC; c++) {
      if (grid[r] && grid[r][c]) rectCells.add(grid[r][c]);
    }
  }

  for (const cell of rectCells) {
    const pos = cellCoords.get(cell);
    if (pos.r1 < minR || pos.r2 > maxR || pos.c1 < minC || pos.c2 > maxC) {
      showToast('Selecione um bloco retangular válido de células.');
      return;
    }
  }

  pushUndoState();

  const targetCell = grid[minR][minC];
  const mergedParts = [];

  rectCells.forEach(cell => {
    const clone = cell.cloneNode(true);
    clone.querySelectorAll('.col-resizer, .row-resizer').forEach(el => el.remove());
    const html = clone.innerHTML.replace(/^(<br\s*\/?>|\s)+|(<br\s*\/?>|\s)+$/gi, '').trim();
    if (html) mergedParts.push(html);
  });

  rectCells.forEach(cell => {
    if (cell !== targetCell) cell.remove();
  });

  targetCell.rowSpan = maxR - minR + 1;
  targetCell.colSpan = maxC - minC + 1;
  targetCell.innerHTML = mergedParts.length > 0 ? mergedParts.join('<br>') : '<br>';

  clearCellSelections();
  activeCell = targetCell;
  setupTableInteractions(activeTable);
  recordPostActionState();
  scheduleAutoSave();
});

document.getElementById('tbl-cell-bg')?.addEventListener('input', (e) => {
  const color = e.target.value;
  if (selectedCells.size > 0) selectedCells.forEach(c => c.style.backgroundColor = color);
  else if (activeCell) activeCell.style.backgroundColor = color;
  recordPostActionState();
  scheduleAutoSave();
});

document.getElementById('tbl-del-table')?.addEventListener('click', () => {
  if (!activeTable) return;
  pushUndoState();
  activeTable.remove();
  document.getElementById('floating-table-menu').style.display = 'none';
  recordPostActionState();
  scheduleAutoSave();
});

/* ==========================================================================
   COLAGEM INTELIGENTE (LISTAS, TABELAS, TEXTO) E IMAGENS
   ========================================================================== */
function getOrderedMarkerForIndex(olEl, indexZeroBased) {
  const typeAttr = (olEl.getAttribute('type') || '1').trim();
  const startAttr = parseInt(olEl.getAttribute('start') || '1', 10) || 1;
  const num = startAttr + indexZeroBased;

  if (typeAttr === 'a') {
    return `${String.fromCharCode(97 + ((num - 1) % 26))}.`;
  }
  if (typeAttr === 'A') {
    return `${String.fromCharCode(65 + ((num - 1) % 26))}.`;
  }
  if (typeAttr === 'i') {
    return `${toRoman(num).toLowerCase()}.`;
  }
  if (typeAttr === 'I') {
    return `${toRoman(num)}.`;
  }
  return `${num}.`;
}

function normalizeSoftWrappedTextInHtml(htmlStr) {
  return (htmlStr || '')
    .replace(/<\/(p|div|blockquote|h[1-6])>/gi, ' ')
    .replace(/<(p|div|blockquote|h[1-6])[^>]*>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\u00A0/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^\s+|\s+$/g, '');
}

function flattenBlockChildrenToInlineHtml(container) {
  const temp = document.createElement('div');
  temp.innerHTML = container.innerHTML || '';
  return normalizeSoftWrappedTextInHtml(temp.innerHTML);
}

function extractCleanItemHtmlFromLi(liEl) {
  const clone = liEl.cloneNode(true);
  clone.querySelectorAll('ul, ol, .list-bullet-marker').forEach(el => el.remove());

  const flatHtml = flattenBlockChildrenToInlineHtml(clone);
  return flatHtml || '\u200B';
}

function normalizeVisualPseudoListsInDoc(doc) {
  const markerRegex = /^(\s*)(?:[•●○▪▫■□▸▹►▻‣⁃–—*-]|\d+\.|[a-zA-Z]\.|[IVXLCDM]+\.)\s+/;
  const blockNodes = Array.from(doc.body.querySelectorAll('p, div')).filter(el => {
    if (el.closest('ul, ol, table')) return false;
    return !el.querySelector('p, div, ul, ol, table');
  });

  let run = [];
  const flushRun = () => {
    if (run.length < 2) {
      run = [];
      return;
    }
    const ulCustom = doc.createElement('ul');
    ulCustom.className = 'custom-list';

    run.forEach((item, idx) => {
      const li = doc.createElement('li');
      li.dataset.level = '0';
      li.style.display = 'flex';
      li.style.alignItems = 'baseline';
      li.style.flexWrap = 'nowrap';

      const bullet = doc.createElement('span');
      bullet.className = 'list-bullet-marker';
      bullet.contentEditable = 'false';
      bullet.textContent = item.marker;
      bullet.style.color = activeListColor || '#1976d2';
      bullet.style.fontSize = '15px';
      bullet.style.flexShrink = '0';

      const contentSpan = doc.createElement('span');
      contentSpan.className = 'list-item-content';
      contentSpan.style.display = 'inline-block';
      contentSpan.style.flex = '1';
      contentSpan.style.minWidth = '0';
      contentSpan.style.whiteSpace = 'pre-wrap';
      contentSpan.innerHTML = item.html || '\u200B';

      li.appendChild(bullet);
      li.appendChild(contentSpan);
      ulCustom.appendChild(li);

      if (idx === 0) {
        item.el.replaceWith(ulCustom);
      } else {
        item.el.remove();
      }
    });

    run = [];
  };

  blockNodes.forEach(el => {
    if (!el.isConnected) return;
    const text = (el.textContent || '').replace(/\u00A0/g, ' ');
    const match = text.match(markerRegex);
    if (match) {
      const rawMarker = match[0].trim();
      const isBulletSym = /^[•●○▪▫■□▸▹►▻‣⁃–—*-]$/.test(rawMarker);
      const marker = isBulletSym ? '•' : rawMarker;

      const clone = el.cloneNode(true);
      const walker = doc.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
      let firstText = walker.nextNode();
      if (firstText) {
        firstText.nodeValue = firstText.nodeValue.replace(/^\s*(?:[•●○▪▫■□▸▹►▻‣⁃–—*-]|\d+\.|[a-zA-Z]\.|[IVXLCDM]+\.)\s+/, '');
      }
      const cleanHtml = flattenBlockChildrenToInlineHtml(clone);
      run.push({ el, marker, html: cleanHtml });
    } else {
      flushRun();
    }
  });
  flushRun();
}

function normalizeExternalListsInDoc(doc) {
  const allLists = Array.from(doc.querySelectorAll('ul, ol')).reverse();

  allLists.forEach(listEl => {
    if (listEl.classList.contains('custom-list')) return;

    const isOrdered = listEl.tagName === 'OL';
    const parentLi = listEl.parentElement?.closest('li');
    const baseLevel = parentLi ? (parseInt(parentLi.dataset.level || '0', 10) || 0) + 1 : 0;

    const ulCustom = doc.createElement('ul');
    ulCustom.className = 'custom-list';

    let itemIndex = 0;

    Array.from(listEl.children).forEach(child => {
      if (child.tagName !== 'LI') return;

      const nestedLists = Array.from(child.querySelectorAll(':scope > ul, :scope > ol'));
      nestedLists.forEach(nl => nl.remove());

      const innerHtml = extractCleanItemHtmlFromLi(child);

      const markerText = isOrdered
        ? getOrderedMarkerForIndex(listEl, itemIndex)
        : '•';

      const li = doc.createElement('li');
      li.dataset.level = String(baseLevel);
      li.style.display = 'flex';
      li.style.alignItems = 'baseline';
      li.style.flexWrap = 'nowrap';
      if (baseLevel > 0) li.style.marginLeft = (baseLevel * 28) + 'px';

      const bullet = doc.createElement('span');
      bullet.className = 'list-bullet-marker';
      bullet.contentEditable = 'false';
      bullet.textContent = markerText;
      bullet.style.color = activeListColor || '#1976d2';
      bullet.style.fontSize = '15px';
      bullet.style.flexShrink = '0';

      const contentSpan = doc.createElement('span');
      contentSpan.className = 'list-item-content';
      contentSpan.style.display = 'inline-block';
      contentSpan.style.flex = '1';
      contentSpan.style.minWidth = '0';
      contentSpan.style.whiteSpace = 'pre-wrap';
      contentSpan.innerHTML = innerHtml;

      li.appendChild(bullet);
      li.appendChild(contentSpan);
      ulCustom.appendChild(li);

      nestedLists.forEach(nl => {
        if (nl.classList.contains('custom-list')) {
          Array.from(nl.children).forEach(subLi => {
            const curSubLvl = parseInt(subLi.dataset.level || '0', 10) || 0;
            const nextSubLvl = Math.max(baseLevel + 1, curSubLvl);
            subLi.dataset.level = String(nextSubLvl);
            subLi.style.marginLeft = (nextSubLvl * 28) + 'px';
            ulCustom.appendChild(subLi);
          });
        }
      });

      itemIndex++;
    });

    if (ulCustom.children.length > 0) {
      listEl.replaceWith(ulCustom);
    }
  });

  normalizeVisualPseudoListsInDoc(doc);
}

function isWhiteOrTransparentColor(val) {
  if (!val) return true;
  const v = val.toLowerCase().replace(/\s+/g, '');
  if (v === 'transparent' || v === 'white' || v === '#fff' || v === '#ffffff' || v === 'inherit' || v === 'initial') {
    return true;
  }
  const rgbMatch = v.match(/^rgba?\((\d+),(\d+),(\d+)(?:,([\d.]+))?\)$/);
  if (rgbMatch) {
    const r = parseInt(rgbMatch[1], 10);
    const g = parseInt(rgbMatch[2], 10);
    const b = parseInt(rgbMatch[3], 10);
    const a = rgbMatch[4] !== undefined ? parseFloat(rgbMatch[4]) : 1;
    if (a === 0) return true;
    if (r >= 245 && g >= 245 && b >= 245) return true;
  }
  return false;
}

function sanitizePastedHtml(rawHtml, isInsideCallout = false) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');

  doc.querySelectorAll('meta, style, script, link, xml, o\\:p, colgroup, col').forEach(el => el.remove());
  normalizeExternalListsInDoc(doc);

  doc.querySelectorAll('font').forEach(fontEl => {
    const span = doc.createElement('span');
    if (fontEl.color) span.style.color = fontEl.color;
    while (fontEl.firstChild) {
      span.appendChild(fontEl.firstChild);
    }
    fontEl.replaceWith(span);
  });

  doc.querySelectorAll('table').forEach(tbl => {
    tbl.removeAttribute('width');
    tbl.removeAttribute('border');
    tbl.removeAttribute('cellspacing');
    tbl.removeAttribute('cellpadding');
    tbl.className = 'editor-table align-left';
    tbl.style.borderCollapse = 'collapse';
    tbl.style.width = '';
    tbl.style.maxWidth = '100%';

    tbl.querySelectorAll('tr').forEach(tr => {
      tr.removeAttribute('height');
      tr.style.height = '';
    });

    tbl.querySelectorAll('td, th').forEach(cell => {
      const bg = cell.style.backgroundColor || cell.getAttribute('bgcolor') || '';
      const align = cell.style.textAlign || cell.getAttribute('align') || '';
      const colSpan = cell.getAttribute('colspan');
      const rowSpan = cell.getAttribute('rowspan');

      cell.removeAttribute('width');
      cell.removeAttribute('height');
      cell.removeAttribute('bgcolor');
      cell.removeAttribute('align');
      cell.removeAttribute('valign');
      cell.removeAttribute('style');

      if (colSpan && parseInt(colSpan, 10) > 1) cell.setAttribute('colspan', colSpan);
      if (rowSpan && parseInt(rowSpan, 10) > 1) cell.setAttribute('rowspan', rowSpan);

      cell.style.width = '140px';
      if (!isInsideCallout && bg && !isWhiteOrTransparentColor(bg)) {
        cell.style.backgroundColor = bg;
      }
      if (align) {
        cell.style.textAlign = align;
      }
      if (!cell.innerHTML.trim()) {
        cell.innerHTML = '<br>';
      }
    });
  });

  doc.body.querySelectorAll('*').forEach(el => {
    if (el.closest('table') && (el.tagName === 'TABLE' || el.tagName === 'TD' || el.tagName === 'TH')) return;
    if (el.closest('ul.custom-list') && (el.tagName === 'UL' || el.tagName === 'LI' || el.classList.contains('list-bullet-marker') || el.classList.contains('list-item-content'))) return;

    el.removeAttribute('face');
    el.removeAttribute('id');
    el.removeAttribute('name');
    el.removeAttribute('bgcolor');
    if (el.className && typeof el.className === 'string' && el.className.includes('Mso')) {
      el.removeAttribute('class');
    }
    if (el.style) {
      el.style.removeProperty('font-family');
      el.style.removeProperty('line-height');
      el.style.removeProperty('margin');
      el.style.removeProperty('margin-top');
      el.style.removeProperty('margin-bottom');
      el.style.removeProperty('padding');
      el.style.removeProperty('padding-top');
      el.style.removeProperty('padding-bottom');
      el.style.removeProperty('height');
      el.style.removeProperty('min-height');
      el.style.removeProperty('vertical-align');
      el.style.removeProperty('letter-spacing');
      el.style.removeProperty('word-spacing');
      el.style.removeProperty('mso-fareast-font-family');
      el.style.removeProperty('mso-bidi-font-family');
      el.style.removeProperty('mso-ascii-font-family');
      el.style.removeProperty('mso-hansi-font-family');

      const bg = el.style.backgroundColor;
      const bgShorthand = el.style.background;
      if (isInsideCallout || isWhiteOrTransparentColor(bg) || isWhiteOrTransparentColor(bgShorthand)) {
        el.style.removeProperty('background');
        el.style.removeProperty('background-color');
      }
    }
    if (el.getAttribute('style') === '') {
      el.removeAttribute('style');
    }
  });

  return doc.body.innerHTML;
}

function buildTableFromPlainText(plainText) {
  const lines = plainText.replace(/\r\n/g, '\n').split('\n').filter(line => line.trim().length > 0);
  if (lines.length === 0) return null;

  const hasTabs = lines.some(line => line.includes('\t'));
  const isMarkdownTable = lines.length >= 2 &&
    lines[0].trim().startsWith('|') &&
    /^\|?[\s:-]+\|/.test(lines[1].trim());

  if (!hasTabs && !isMarkdownTable) return null;

  const table = document.createElement('table');
  table.className = 'editor-table align-left';
  table.style.borderCollapse = 'collapse';
  table.style.maxWidth = '100%';
  const tbody = document.createElement('tbody');

  if (isMarkdownTable) {
    lines.forEach((line, idx) => {
      if (idx === 1 && /^\|?[\s:-]+\|/.test(line.trim())) return;
      const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|');
      const tr = document.createElement('tr');
      cells.forEach(text => {
        const td = document.createElement('td');
        td.style.width = '140px';
        td.textContent = text.trim();
        if (!td.textContent) td.innerHTML = '<br>';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  } else {
    lines.forEach(line => {
      const cells = line.split('\t');
      const tr = document.createElement('tr');
      cells.forEach(text => {
        const td = document.createElement('td');
        td.style.width = '140px';
        td.textContent = text.trim();
        if (!td.textContent) td.innerHTML = '<br>';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }

  table.appendChild(tbody);
  return table;
}

editorCanvas.addEventListener('paste', async (e) => {
  const clipboardData = e.clipboardData || e.originalEvent?.clipboardData;
  if (!clipboardData) return;

  const items = clipboardData.items;
  if (items) {
    for (const item of items) {
      if (item.type.indexOf('image') !== -1) {
        e.preventDefault();
        const blob = item.getAsFile();
        const ext = blob.type.split('/')[1] || 'png';
        const filePath = `${currentUser.id}/${Date.now()}.${ext}`;

        setSyncStatus('saving', 'Enviando imagem...');
        const { error: upErr } = await sb.storage
          .from('caderno-imagens')
          .upload(filePath, blob, { contentType: blob.type });

        if (upErr) {
          alert('Erro ao enviar imagem para o Storage: ' + upErr.message);
          setSyncStatus('error', 'Erro no upload');
          return;
        }

        const { data: pubUrl } = sb.storage.from('caderno-imagens').getPublicUrl(filePath);
        pushUndoState();
        createResizableImage(pubUrl.publicUrl);
        recordPostActionState();
        scheduleAutoSave();
        return;
      }
    }
  }

  const sel = window.getSelection();
  const anchorEl = sel && sel.rangeCount > 0
    ? (sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode)
    : null;
  const currentLi = anchorEl?.closest('li');
  const activeCallout = anchorEl?.closest('.callout-box');
  const isInsideCallout = !!(activeCallout && editorCanvas.contains(activeCallout));

  const htmlData = clipboardData.getData('text/html');
  const plainText = clipboardData.getData('text/plain');

  if (currentLi && editorCanvas.contains(currentLi) && currentLi.closest('ul.custom-list')) {
    const tempDiv = document.createElement('div');
    if (htmlData) {
      tempDiv.innerHTML = sanitizePastedHtml(htmlData, isInsideCallout);
    }

    const parsedLis = Array.from(tempDiv.querySelectorAll('ul.custom-list > li'));
    const plainLines = (plainText || '')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map(l => l.trim())
      .filter(l => l.length > 0);

    if (parsedLis.length > 1 || (!htmlData && plainLines.length > 1)) {
      e.preventDefault();
      pushUndoState();

      const bullet = currentLi.querySelector('.list-bullet-marker');
      const baseSym = bullet ? bullet.textContent.trim() : '•';
      const baseColor = bullet ? (bullet.style.color || activeListColor) : activeListColor;
      const baseLevel = parseInt(currentLi.dataset.level || '0', 10) || 0;
      const currentIsEmpty = getListItemTextWithoutBullet(currentLi) === '';

      const itemsToInsert = [];

      if (parsedLis.length > 1) {
        parsedLis.forEach((pLi, idx) => {
          const pSym = pLi.querySelector('.list-bullet-marker')?.textContent.trim() || formatSequenceMarker(baseSym, idx);
          const pHtml = getListItemHtmlWithoutBullet(pLi);
          const pSubLvl = parseInt(pLi.dataset.level || '0', 10) || 0;
          itemsToInsert.push({ sym: pSym, html: pHtml, level: baseLevel + pSubLvl });
        });
      } else {
        plainLines.forEach((line, idx) => {
          const m = line.match(/^(?:[•●○▪▫■□▸▹►▻‣⁃–—*-]|(\d+\.|[a-zA-Z]\.|[IVXLCDM]+\.))\s+(.*)$/);
          const sym = m ? (m[1] || baseSym) : formatSequenceMarker(baseSym, idx);
          const text = m ? m[2] : line;
          itemsToInsert.push({ sym, html: escapeHtml(text), level: baseLevel });
        });
      }

      let cursorLi = currentLi;
      itemsToInsert.forEach((item, idx) => {
        if (idx === 0 && currentIsEmpty) {
          const curBullet = currentLi.querySelector('.list-bullet-marker');
          const curContent = currentLi.querySelector('.list-item-content');
          if (curBullet) curBullet.textContent = item.sym;
          if (curContent) curContent.innerHTML = item.html || '\u200B';
          cursorLi = currentLi;
        } else {
          const newLi = createListItemElementFromHtml(item.sym, item.html, baseColor, item.level);
          cursorLi.after(newLi);
          cursorLi = newLi;
        }
      });

      rebindDynamicElements();
      focusEndOfListItem(cursorLi);
      recordPostActionState();
      scheduleAutoSave();
      return;
    }

    if (htmlData) {
      e.preventDefault();
      pushUndoState();
      const inlineHtml = flattenBlockChildrenToInlineHtml(tempDiv);
      document.execCommand('insertHTML', false, inlineHtml);
      normalizeAllBlocksLineHeight();
      recordPostActionState();
      scheduleAutoSave();
      return;
    }
  }

  if (htmlData) {
    const cleanHtml = sanitizePastedHtml(htmlData, isInsideCallout);
    if (cleanHtml.trim().length > 0) {
      e.preventDefault();
      pushUndoState();
      document.execCommand('insertHTML', false, cleanHtml);
      rebindDynamicElements();
      recordPostActionState();
      scheduleAutoSave();
      return;
    }
  }

  if (plainText) {
    const parsedTable = buildTableFromPlainText(plainText);
    if (parsedTable) {
      e.preventDefault();
      pushUndoState();
      insertNodeAtCursor(parsedTable);
      const pAfter = document.createElement('p');
      pAfter.innerHTML = '<br>';
      parsedTable.after(pAfter);
      rebindDynamicElements();
      recordPostActionState();
      scheduleAutoSave();
      return;
    }

    const plainLines = plainText.replace(/\r\n/g, '\n').split('\n').map(l => l.trim()).filter(Boolean);
    const markerRegex = /^(?:[•●○▪▫■□▸▹►▻‣⁃–—*-]|(\d+\.|[a-zA-Z]\.|[IVXLCDM]+\.))\s+(.*)$/;
    const matchingLines = plainLines.filter(l => markerRegex.test(l));

    if (plainLines.length >= 2 && matchingLines.length >= Math.ceil(plainLines.length * 0.6)) {
      e.preventDefault();
      pushUndoState();
      const ul = document.createElement('ul');
      ul.className = 'custom-list';

      plainLines.forEach((line, idx) => {
        const m = line.match(markerRegex);
        const sym = m ? (m[1] || '•') : formatSequenceMarker('•', idx);
        const text = m ? m[2] : line;
        const li = createListItemElement(sym, text, activeListColor, 0);
        ul.appendChild(li);
      });

      insertNodeAtCursor(ul);
      rebindDynamicElements();
      focusEndOfListItem(ul.lastElementChild);
      recordPostActionState();
      scheduleAutoSave();
      return;
    }

    if (plainText.includes('\n')) {
      e.preventDefault();
      pushUndoState();
      const paragraphs = plainText.replace(/\r\n/g, '\n').split('\n');
      const normalizedHtml = paragraphs
        .map(line => line.trim().length > 0 ? `<p>${escapeHtml(line)}</p>` : '<p><br></p>')
        .join('');
      document.execCommand('insertHTML', false, normalizedHtml);
      rebindDynamicElements();
      recordPostActionState();
      scheduleAutoSave();
    }
  }
});

function createResizableImage(src) {
  const wrapper = document.createElement('div');
  wrapper.className = 'resizable-img-wrapper align-left';
  wrapper.contentEditable = 'false';
  wrapper.style.width = '420px';

  const img = document.createElement('img');
  img.src = src;
  wrapper.appendChild(img);

  ['nw', 'ne', 'sw', 'se'].forEach(pos => {
    const handle = document.createElement('div');
    handle.className = `img-handle ${pos}`;
    wrapper.appendChild(handle);
  });

  insertNodeAtCursor(wrapper);
  const br = document.createElement('p');
  br.innerHTML = '<br>';
  wrapper.after(br);
  setupImageResize(wrapper);
}

function showImageMenu(wrapper) {
  if (!floatingImageMenu || !wrapper) return;
  const rect = wrapper.getBoundingClientRect();
  floatingImageMenu.style.display = 'flex';
  floatingImageMenu.style.top = Math.max(50, rect.top - 42) + 'px';
  floatingImageMenu.style.left = Math.max(16, rect.left) + 'px';
}

function hideImageMenu() {
  if (floatingImageMenu) floatingImageMenu.style.display = 'none';
}

function clearImageSelections() {
  editorCanvas.querySelectorAll('.resizable-img-wrapper.selected').forEach(w => w.classList.remove('selected'));
  activeImageWrapper = null;
  hideImageMenu();
}

function setActiveImageAlignment(align) {
  if (!activeImageWrapper) return;
  pushUndoState();
  activeImageWrapper.classList.remove('align-left', 'align-center', 'align-right');
  activeImageWrapper.classList.add('align-' + align);
  showImageMenu(activeImageWrapper);
  recordPostActionState();
  scheduleAutoSave();
}

document.getElementById('img-align-left')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setActiveImageAlignment('left');
});

document.getElementById('img-align-center')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setActiveImageAlignment('center');
});

document.getElementById('img-align-right')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setActiveImageAlignment('right');
});

document.getElementById('img-delete-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!activeImageWrapper) return;
  pushUndoState();
  activeImageWrapper.remove();
  clearImageSelections();
  recordPostActionState();
  scheduleAutoSave();
});

function setupImageResize(wrapper) {
  wrapper.addEventListener('click', (e) => {
    e.stopPropagation();
    clearCalloutSelections();
    editorCanvas.querySelectorAll('.resizable-img-wrapper.selected').forEach(w => w.classList.remove('selected'));
    wrapper.classList.add('selected');
    activeImageWrapper = wrapper;
    showImageMenu(wrapper);
  });

  wrapper.querySelectorAll('.img-handle').forEach(handle => {
    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      pushUndoState();
      const startX = e.clientX;
      const startWidth = wrapper.offsetWidth;
      const isLeft = handle.classList.contains('nw') || handle.classList.contains('sw');

      function onMouseMove(moveEvent) {
        const delta = isLeft ? (startX - moveEvent.clientX) : (moveEvent.clientX - startX);
        wrapper.style.width = Math.max(80, startWidth + delta) + 'px';
        if (activeImageWrapper === wrapper) {
          showImageMenu(wrapper);
        }
      }
      function onMouseUp() {
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        recordPostActionState();
        scheduleAutoSave();
      }
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    });
  });
}

/* ==========================================================================
   MARCADORES (CALLOUTS): REDIMENSIONAMENTO, ALINHAMENTO E MENU FLUTUANTE
   ========================================================================== */
function showCalloutMenu(box) {
  if (!floatingCalloutMenu || !box) return;
  const rect = box.getBoundingClientRect();
  floatingCalloutMenu.style.display = 'flex';
  floatingCalloutMenu.style.top = Math.max(50, rect.top - 42) + 'px';
  floatingCalloutMenu.style.left = Math.max(16, rect.left) + 'px';
}

function hideCalloutMenu() {
  if (floatingCalloutMenu) floatingCalloutMenu.style.display = 'none';
}

function clearCalloutSelections() {
  editorCanvas.querySelectorAll('.callout-box.selected').forEach(b => b.classList.remove('selected'));
  activeCalloutBox = null;
  hideCalloutMenu();
}

function setActiveCalloutAlignment(align) {
  if (!activeCalloutBox) return;
  pushUndoState();
  activeCalloutBox.classList.remove('align-left', 'align-center', 'align-right');
  activeCalloutBox.classList.add('align-' + align);

  if (align === 'left') {
    const indentSteps = parseInt(activeCalloutBox.dataset.indent || '0', 10) || 0;
    activeCalloutBox.style.marginLeft = indentSteps > 0 ? `${indentSteps * 28}px` : '0px';
    activeCalloutBox.style.marginRight = 'auto';
  } else if (align === 'center') {
    activeCalloutBox.dataset.indent = '0';
    activeCalloutBox.style.maxWidth = '100%';
    activeCalloutBox.style.marginLeft = 'auto';
    activeCalloutBox.style.marginRight = 'auto';
  } else if (align === 'right') {
    activeCalloutBox.dataset.indent = '0';
    activeCalloutBox.style.maxWidth = '100%';
    activeCalloutBox.style.marginLeft = 'auto';
    activeCalloutBox.style.marginRight = '0px';
  }

  showCalloutMenu(activeCalloutBox);
  recordPostActionState();
  scheduleAutoSave();
}

document.getElementById('callout-align-left')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setActiveCalloutAlignment('left');
});

document.getElementById('callout-align-center')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setActiveCalloutAlignment('center');
});

document.getElementById('callout-align-right')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setActiveCalloutAlignment('right');
});

document.getElementById('callout-delete-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!activeCalloutBox) return;
  pushUndoState();
  activeCalloutBox.remove();
  clearCalloutSelections();
  recordPostActionState();
  scheduleAutoSave();
});

function setupCalloutInteractions(box) {
  if (!box) return;
  box.querySelectorAll('.callout-handle').forEach(h => h.remove());

  if (!box.classList.contains('align-left') &&
      !box.classList.contains('align-center') &&
      !box.classList.contains('align-right')) {
    box.classList.add('align-left');
  }

  // Garante um contêiner interno dedicado ao texto editável do marcador
  let contentDiv = box.querySelector(':scope > .callout-content');
  if (!contentDiv) {
    contentDiv = document.createElement('div');
    contentDiv.className = 'callout-content';
    contentDiv.style.margin = '0';

    const nodesToMove = Array.from(box.childNodes).filter(n => {
      if (n.nodeType === 1) {
        return !n.classList.contains('callout-badge-title') && !n.classList.contains('callout-handle');
      }
      return true;
    });

    nodesToMove.forEach(n => contentDiv.appendChild(n));
    if (!contentDiv.textContent.trim() && !contentDiv.querySelector('img, ul, ol, table, br')) {
      const p = document.createElement('p');
      p.style.margin = '0';
      p.innerHTML = '<br>';
      contentDiv.appendChild(p);
    }
    box.appendChild(contentDiv);
  }

  // Remove qualquer fundo branco residual dentro de marcadores antigos ou colados
  box.querySelectorAll('*').forEach(el => {
    if (el.classList.contains('callout-handle')) return;
    el.removeAttribute('bgcolor');
    if (el.style) {
      el.style.removeProperty('background');
      el.style.removeProperty('background-color');
    }
  });

  ['nw', 'ne', 'sw', 'se'].forEach(pos => {
    const handle = document.createElement('div');
    handle.className = `callout-handle ${pos}`;
    handle.contentEditable = 'false';
    handle.title = 'Arraste para redimensionar o destaque';
    box.appendChild(handle);

    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      pushUndoState();
      clearImageSelections();

      editorCanvas.querySelectorAll('.callout-box.selected').forEach(b => b.classList.remove('selected'));
      box.classList.add('selected');
      activeCalloutBox = box;
      showCalloutMenu(box);

      const startX = e.clientX;
      const startY = e.clientY;
      const startWidth = box.offsetWidth;
      const startHeight = box.offsetHeight;
      const isLeft = pos === 'nw' || pos === 'sw';
      const isTop = pos === 'nw' || pos === 'ne';

      function onMouseMove(moveEvent) {
        const deltaX = isLeft ? (startX - moveEvent.clientX) : (moveEvent.clientX - startX);
        const deltaY = isTop ? (startY - moveEvent.clientY) : (moveEvent.clientY - startY);
        const maxParentW = box.parentElement ? box.parentElement.clientWidth : 900;
        const newW = Math.max(140, Math.min(maxParentW, startWidth + deltaX));
        const newH = Math.max(38, startHeight + deltaY);

        box.style.width = newW + 'px';
        box.style.minHeight = newH + 'px';
        showCalloutMenu(box);
      }

      function onMouseUp() {
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        recordPostActionState();
        scheduleAutoSave();
      }

      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    });
  });

  box.addEventListener('click', (e) => {
    if (e.target.closest('.callout-handle')) return;
    clearImageSelections();
    editorCanvas.querySelectorAll('.callout-box.selected').forEach(b => b.classList.remove('selected'));
    box.classList.add('selected');
    activeCalloutBox = box;
    showCalloutMenu(box);

    // Se o usuário clicou na moldura externa (fora do texto), posiciona o cursor no texto interno
    const contentArea = box.querySelector(':scope > .callout-content');
    if (contentArea && !contentArea.contains(e.target)) {
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(contentArea);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
  });
}

function normalizeAllBlocksLineHeight() {
  editorCanvas.querySelectorAll('p, div, li').forEach(blk => {
    if (blk === editorCanvas ||
        blk.classList.contains('callout-box') ||
        blk.classList.contains('callout-content') ||
        blk.classList.contains('resizable-img-wrapper') ||
        blk.classList.contains('img-handle') ||
        blk.classList.contains('callout-handle') ||
        blk.classList.contains('col-resizer') ||
        blk.classList.contains('row-resizer') ||
        blk.classList.contains('table-corner-resizer') ||
        blk.classList.contains('list-item-content')) return;

    const compFontSize = parseFloat(window.getComputedStyle(blk).fontSize) || 15;
    const targetLH = blk.dataset.lineSpacing !== undefined
      ? (compFontSize + parseFloat(blk.dataset.lineSpacing)) + 'px'
      : '1.35';

    blk.style.lineHeight = targetLH;
    blk.querySelectorAll('span, b, strong, i, em, u, a').forEach(inlineEl => {
      if (!inlineEl.classList.contains('list-bullet-marker')) {
        inlineEl.style.lineHeight = targetLH;
      }
    });
  });
}

function rebindDynamicElements() {
  editorCanvas.querySelectorAll('.editor-table').forEach(setupTableInteractions);
  editorCanvas.querySelectorAll('.resizable-img-wrapper').forEach(setupImageResize);
  editorCanvas.querySelectorAll('.callout-box').forEach(setupCalloutInteractions);
  normalizeAllBlocksLineHeight();

  editorCanvas.querySelectorAll('ul.custom-list li').forEach((li, idx) => {
    if (!li.dataset.level) {
      const ml = parseInt(li.style.marginLeft || '0', 10) || 0;
      li.dataset.level = String(Math.round(ml / 28));
    }
    li.style.display = 'flex';
    li.style.alignItems = 'baseline';
    li.style.flexWrap = 'nowrap';

    let bullet = li.querySelector('.list-bullet-marker');
    if (!bullet) {
      bullet = document.createElement('span');
      bullet.className = 'list-bullet-marker';
      bullet.contentEditable = 'false';
      bullet.textContent = formatSequenceMarker('•', idx);
      bullet.style.color = activeListColor || '#1976d2';
      bullet.style.fontSize = '15px';
      bullet.style.flexShrink = '0';
      li.insertBefore(bullet, li.firstChild);
    }

    let contentBox = li.querySelector('.list-item-content');
    if (!contentBox) {
      contentBox = document.createElement('span');
      contentBox.className = 'list-item-content';
      contentBox.style.display = 'inline-block';
      contentBox.style.flex = '1';
      contentBox.style.minWidth = '0';
      contentBox.style.whiteSpace = 'pre-wrap';

      const nodesToMove = [];
      li.childNodes.forEach(node => {
        if (node !== bullet) nodesToMove.push(node);
      });
      nodesToMove.forEach(node => contentBox.appendChild(node));

      if (contentBox.textContent.trim().length === 0 && !contentBox.querySelector('img')) {
        contentBox.textContent = '\u200B';
      }
      li.appendChild(contentBox);
    }
  });
}

/* ==========================================================================
   MENUS FLUTUANTES ARRASTÁVEIS E POPOVER DO SÍMBOLO DA LISTA
   ========================================================================== */
function makeDraggable(menuEl, handleEl) {
  if (!menuEl || !handleEl) return;
  let isDragging = false, offsetX = 0, offsetY = 0;
  handleEl.addEventListener('mousedown', (e) => {
    isDragging = true;
    const rect = menuEl.getBoundingClientRect();
    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;
    e.preventDefault();
  });
  document.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    menuEl.style.left = Math.max(8, Math.min(window.innerWidth - menuEl.offsetWidth - 8, e.clientX - offsetX)) + 'px';
    menuEl.style.top = Math.max(50, Math.min(window.innerHeight - menuEl.offsetHeight - 8, e.clientY - offsetY)) + 'px';
  });
  document.addEventListener('mouseup', () => { isDragging = false; });
}

makeDraggable(document.getElementById('floating-text-menu'), document.getElementById('floating-text-drag'));
makeDraggable(document.getElementById('floating-table-menu'), document.getElementById('floating-table-drag'));
makeDraggable(bulletPopover, document.getElementById('bullet-popover-drag'));
makeDraggable(floatingImageMenu, document.getElementById('floating-image-drag'));
makeDraggable(floatingCalloutMenu, document.getElementById('floating-callout-drag'));

function updateFloatingTextMenu() {
  const menu = document.getElementById('floating-text-menu');
  const sel = window.getSelection();
  const hasMulti = editorCanvas.querySelectorAll('.ctrl-multi-selected').length > 0;

  if (!hasMulti && (!sel || sel.rangeCount === 0 || sel.isCollapsed || !editorCanvas.contains(sel.anchorNode))) {
    menu.style.display = 'none';
    return;
  }

  let rect;
  if (hasMulti) {
    rect = editorCanvas.querySelector('.ctrl-multi-selected').getBoundingClientRect();
  } else {
    rect = sel.getRangeAt(0).getBoundingClientRect();
  }

  if (rect.width === 0 && rect.height === 0) {
    menu.style.display = 'none';
    return;
  }

  menu.style.display = 'flex';
  const menuWidth = menu.offsetWidth || 430;
  const menuHeight = menu.offsetHeight || 38;
  const topToolbarHeight = 52;
  const margin = 10;

  let topPos = rect.top - menuHeight - 8;
  if (topPos < topToolbarHeight) {
    topPos = rect.bottom + 8;
  }
  topPos = Math.max(topToolbarHeight, Math.min(window.innerHeight - menuHeight - margin, topPos));

  let leftPos = rect.left;
  leftPos = Math.max(margin, Math.min(window.innerWidth - menuWidth - margin, leftPos));

  menu.style.top = topPos + 'px';
  menu.style.left = leftPos + 'px';
}

document.addEventListener('selectionchange', () => {
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0 && editorCanvas.contains(sel.anchorNode)) {
    savedSelectionRange = sel.getRangeAt(0).cloneRange();
    updateFloatingTextMenu();
  }
});

editorCanvas.addEventListener('click', (e) => {
  const bullet = e.target.closest('.list-bullet-marker');
  if (bullet) {
    e.stopPropagation();

    if (e.ctrlKey || e.metaKey) {
      if (bullet.classList.contains('bullet-selected')) {
        bullet.classList.remove('bullet-selected');
        selectedBullets = selectedBullets.filter(b => b !== bullet);
      } else {
        bullet.classList.add('bullet-selected');
        selectedBullets.push(bullet);
        activeBulletEl = bullet;
      }
      const titleEl = document.getElementById('bullet-popover-title');
      if (titleEl) titleEl.textContent = selectedBullets.length > 1 ? `Editar (${selectedBullets.length} itens)` : 'Editar Símbolo';
      return;
    }

    openBulletEditorForMarker(bullet);
  }
});

document.addEventListener('mousedown', (e) => {
  // Clicar em qualquer botão de outro menu ou barra de ferramentas oculta o menu flutuante de texto
  if (!e.target.closest('#floating-text-menu') &&
      !e.target.closest('#ft-align-popover') &&
      !e.target.closest('#editor-canvas')) {
    const ftMenu = document.getElementById('floating-text-menu');
    if (ftMenu) ftMenu.style.display = 'none';
    if (ftAlignPopover) ftAlignPopover.style.display = 'none';
  }

  if (!e.target.closest('#bullet-editor-popover') && !e.target.closest('.list-bullet-marker')) {
    if (bulletPopover) bulletPopover.style.display = 'none';
    clearBulletSelections();
  }
  if (!e.target.closest('#floating-image-menu') && !e.target.closest('.resizable-img-wrapper')) {
    clearImageSelections();
  }
  if (!e.target.closest('#floating-callout-menu') && !e.target.closest('.callout-box')) {
    clearCalloutSelections();
  }
  if (!e.target.closest('.custom-popover') &&
      !e.target.closest('#text-color-menu-btn') &&
      !e.target.closest('#ft-text-color-btn') &&
      !e.target.closest('#highlight-color-menu-btn') &&
      !e.target.closest('#ft-highlight-btn') &&
      !e.target.closest('#spacing-menu-btn') &&
      !e.target.closest('#ft-spacing-btn') &&
      !e.target.closest('#ft-align-menu-btn') &&
      !e.target.closest('#insert-table-btn') &&
      !e.target.closest('#list-menu-btn') &&
      !e.target.closest('#styles-menu-btn') &&
      !e.target.closest('#callouts-menu-btn') &&
      !e.target.closest('#index-menu-btn') &&
      !e.target.closest('#floating-index-toggle-btn')) {
    closeAllPopovers();
  }
});

/* ==========================================================================
   UTILITÁRIOS E AUTO-SAVE
   ========================================================================== */
function insertNodeAtCursor(node) {
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0 && editorCanvas.contains(sel.anchorNode)) {
    const range = sel.getRangeAt(0);
    range.deleteContents();
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  } else {
    editorCanvas.appendChild(node);
  }
}

function getClosestBlock(node) {
  let curr = node?.nodeType === 3 ? node.parentElement : node;
  while (curr && curr !== editorCanvas) {
    if (['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'BLOCKQUOTE', 'TD', 'TH'].includes(curr.tagName) &&
        !curr.classList.contains('list-item-content') &&
        !curr.classList.contains('callout-box') &&
        !curr.classList.contains('callout-content')) {
      return curr;
    }
    curr = curr.parentElement;
  }
  return null;
}

function rgbToHex(rgb) {
  if (!rgb) return '#1976d2';
  if (rgb.startsWith('#')) return rgb;
  const match = rgb.match(/\d+/g);
  if (!match || match.length < 3) return '#1976d2';
  return '#' + match.slice(0, 3).map(x => parseInt(x, 10).toString(16).padStart(2, '0')).join('');
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

let autoSaveTimer = null;
function scheduleAutoSave() {
  clearTimeout(autoSaveTimer);
  setSyncStatus('saving', 'Alterações não salvas...');
  autoSaveTimer = setTimeout(saveCurrentPageToSupabase, 1200);
}

editorCanvas.addEventListener('input', () => {
  clearTimeout(typingUndoTimer);
  typingUndoTimer = setTimeout(commitTypingSnapshot, 700);
  refreshFloatingIndexIfOpen();
  scheduleAutoSave();
});

document.getElementById('page-title-input')?.addEventListener('input', scheduleAutoSave);
document.getElementById('undo-btn')?.addEventListener('click', performUndo);

// Inicializa o app
initAuth();
