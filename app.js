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

let activeNotebookId = null;
let expandedNotebookIds = new Set();
let activeSectionId = null;
let activePageId = null;

// Controle do Modal Centralizado
let modalState = null;

// Paletas de 6 cores persistentes no Supabase (user_presets)
const DEFAULT_TEXT_COLORS = ['#1c1b1f', '#d32f2f', '#1976d2', '#2e7d32', '#ed6c02', '#7b1fa2'];
const DEFAULT_HIGHLIGHT_COLORS = ['#fef08a', '#bbf7d0', '#bfdbfe', '#fecdd3', '#e9d5ff', '#fed7aa'];
let textColorPalette = [...DEFAULT_TEXT_COLORS];
let highlightColorPalette = [...DEFAULT_HIGHLIGHT_COLORS];
let textPaletteRowId = null;
let highlightPaletteRowId = null;
let activePaletteType = null; // 'text' | 'highlight'
let isEditingPalette = false;
let editingSwatchIndex = null;

// Preservação de Seleção
let savedSelectionRange = null;

let undoStack = [];
const MAX_UNDO = 40;
let copiedFormat = null;
let activeTable = null;
let activeCell = null;
let selectedCells = new Set();
let isDraggingCells = false;
let activeBulletEl = null;

const syncBadge = document.getElementById('sync-badge');
const editorCanvas = document.getElementById('editor-canvas');
const bulletPopover = document.getElementById('bullet-editor-popover');

function setSyncStatus(status, text) {
  if (!syncBadge) return;
  syncBadge.className = status;
  syncBadge.textContent = text;
}

/* ==========================================================================
   AUTENTICAÇÃO SUPABASE
   ========================================================================== */
async function initAuth() {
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
    textColorPalette = txtPalRow.style_json.colors;
    textPaletteRowId = txtPalRow.id;
  }

  const hlPalRow = allPresets.find(p => p.name === '__SYS_HIGHLIGHT_PALETTE__');
  if (hlPalRow && Array.isArray(hlPalRow.style_json?.colors)) {
    highlightColorPalette = hlPalRow.style_json.colors;
    highlightPaletteRowId = hlPalRow.id;
  }

  presets = allPresets.filter(p => !p.name.startsWith('__SYS_'));

  activeNotebookId = notebooks[0]?.id || null;
  if (activeNotebookId) expandedNotebookIds.add(activeNotebookId);

  const firstSec = sections.find(s => s.notebook_id === activeNotebookId);
  activeSectionId = firstSec?.id || null;
  const firstPage = pages.find(p => p.section_id === activeSectionId);
  activePageId = firstPage?.id || null;

  renderPresetsSelect();
  renderAllNav();
  setSyncStatus('', 'Sincronizado');
}

async function saveCurrentPageToSupabase() {
  const page = pages.find(p => p.id === activePageId);
  if (!page) return;
  setSyncStatus('saving', 'Salvando...');

  page.title = document.getElementById('page-title-input').value;
  const clone = editorCanvas.cloneNode(true);
  clone.querySelectorAll('.ctrl-multi-selected').forEach(el => el.classList.remove('ctrl-multi-selected'));
  clone.querySelectorAll('.cell-selected').forEach(el => el.classList.remove('cell-selected'));
  clone.querySelectorAll('.selected').forEach(el => el.classList.remove('selected'));
  page.content = clone.innerHTML;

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
   MODAL CENTRALIZADO: CRIAR CADERNO (EM BRANCO) E EDITAR / EXCLUIR ITENS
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
    itemModalTitle.textContent = pg.is_subpage ? 'Editar Subpágina' : 'Editar Página';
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
   ÁRVORE DE CADERNOS (SEM BOLINHA) + SEÇÕES EXPANSÍVEIS ABAIXO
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
            <span style="color:${nbColor}">📑</span>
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

function renderPagesList() {
  const list = document.getElementById('pages-list');
  list.innerHTML = '';
  if (!activeSectionId) return;

  const activeNb = notebooks.find(n => n.id === activeNotebookId);
  const accentColor = activeNb?.color || '#1976d2';

  const secPages = pages.filter(p => p.section_id === activeSectionId);
  secPages.forEach((page, idx) => {
    const li = document.createElement('li');
    li.className = 'tree-item ' + (page.is_subpage ? 'subpage-item' : 'page-item') + (page.id === activePageId ? ' active' : '');
    li.draggable = true;

    if (!page.is_subpage) li.style.borderLeftColor = accentColor;
    if (page.id === activePageId) li.style.borderColor = accentColor;

    li.innerHTML = `
      <span class="item-title">${escapeHtml(page.title || 'Sem título')}</span>
      <div class="item-actions">
        <button class="mini-icon-btn promote-btn" title="Página Principal (←)">←</button>
        <button class="mini-icon-btn demote-btn" title="Subpágina (→)">→</button>
        <button class="mini-icon-btn edit-btn" title="Editar Página">✎</button>
      </div>
    `;

    li.addEventListener('click', (e) => {
      if (e.target.closest('.item-actions')) return;
      activePageId = page.id;
      renderPagesList();
      loadActivePageIntoEditor();
    });

    li.querySelector('.promote-btn').addEventListener('click', async (e) => {
      e.stopPropagation();
      page.is_subpage = false;
      renderPagesList();
      await sb.from('pages').update({ is_subpage: false }).eq('id', page.id);
    });

    li.querySelector('.demote-btn').addEventListener('click', async (e) => {
      e.stopPropagation();
      page.is_subpage = true;
      renderPagesList();
      await sb.from('pages').update({ is_subpage: true }).eq('id', page.id);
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
        if (deltaX > 25) movedItem.is_subpage = true;
        else if (deltaX < -25) movedItem.is_subpage = false;

        secPages.splice(idx, 0, movedItem);
        secPages.forEach((p, i) => p.position = i);
        pages.sort((a, b) => a.position - b.position);
        renderPagesList();

        await Promise.all(secPages.map((p, i) =>
          sb.from('pages').update({ position: i, is_subpage: p.is_subpage }).eq('id', p.id)
        ));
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
    return;
  }
  titleInput.placeholder = 'Título da Página...';
  titleInput.value = page.title;
  editorCanvas.innerHTML = page.content || '<p><br></p>';
  undoStack = [editorCanvas.innerHTML];
  rebindDynamicElements();
}

document.getElementById('add-page-btn')?.addEventListener('click', async () => {
  if (!activeSectionId) {
    alert('Selecione ou crie uma seção dentro de um caderno primeiro.');
    return;
  }
  const count = pages.filter(p => p.section_id === activeSectionId).length;
  const { data: pg } = await sb.from('pages').insert({
    user_id: currentUser.id, section_id: activeSectionId, title: 'Nova Página', content: '<p><br></p>', is_subpage: false, position: count
  }).select().single();
  pages.push(pg);

  activePageId = pg.id;
  renderPagesList();
  loadActivePageIntoEditor();
  document.getElementById('page-title-input').focus();
});

document.getElementById('toggle-sidebar-btn')?.addEventListener('click', () => {
  document.getElementById('sidebar').classList.toggle('collapsed');
});

/* ==========================================================================
   PALETA DE 6 CORES (TEXTO E MARCA-TEXTO) COM EDIÇÃO E PERSISTÊNCIA SUPABASE
   ========================================================================== */
const colorPalettePopover = document.getElementById('color-palette-popover');
const palettePopoverTitle = document.getElementById('palette-popover-title');
const paletteSwatchesGrid = document.getElementById('palette-swatches-grid');
const paletteActionsRow = document.getElementById('palette-actions-row');
const paletteEditHint = document.getElementById('palette-edit-hint');
const hiddenPaletteColorInput = document.getElementById('hidden-palette-color-input');

function openColorPalettePopover(type, anchorBtn) {
  if (!colorPalettePopover) return;
  saveCurrentSelection();
  activePaletteType = type;
  isEditingPalette = false;
  if (paletteEditHint) paletteEditHint.style.display = 'none';
  const editBtn = document.getElementById('toggle-edit-palette-btn');
  if (editBtn) editBtn.textContent = '✎ Editar';

  if (type === 'text') {
    if (palettePopoverTitle) palettePopoverTitle.textContent = 'Cor do Texto';
    if (paletteActionsRow) paletteActionsRow.style.display = 'none';
  } else {
    if (palettePopoverTitle) palettePopoverTitle.textContent = 'Marca-Texto';
    if (paletteActionsRow) paletteActionsRow.style.display = 'block';
  }

  renderPaletteSwatches();

  const rect = anchorBtn.getBoundingClientRect();
  colorPalettePopover.style.zIndex = '9999';
  colorPalettePopover.style.display = 'flex';
  colorPalettePopover.style.top = (rect.bottom + 6) + 'px';
  colorPalettePopover.style.left = Math.min(window.innerWidth - 230, Math.max(10, rect.left)) + 'px';
}

function renderPaletteSwatches() {
  if (!paletteSwatchesGrid) return;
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
        if (hiddenPaletteColorInput) {
          hiddenPaletteColorInput.value = hex;
          hiddenPaletteColorInput.click();
        }
      } else {
        restoreSavedSelection();
        if (activePaletteType === 'text') {
          const ind1 = document.getElementById('text-color-indicator');
          const ind2 = document.getElementById('ft-text-color-indicator');
          if (ind1) ind1.style.borderBottomColor = hex;
          if (ind2) ind2.style.borderBottomColor = hex;
          applyFormatting(el => el.style.color = hex);
        } else {
          const bar1 = document.getElementById('highlight-bar-indicator');
          const bar2 = document.getElementById('ft-highlight-bar-indicator');
          if (bar1) bar1.setAttribute('fill', hex);
          if (bar2) bar2.setAttribute('fill', hex);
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
  if (paletteEditHint) paletteEditHint.style.display = isEditingPalette ? 'block' : 'none';
  e.target.textContent = isEditingPalette ? '✔ Concluir' : '✎ Editar';
  renderPaletteSwatches();
});

hiddenPaletteColorInput?.addEventListener('input', async (e) => {
  if (editingSwatchIndex === null || !activePaletteType) return;
  const newColor = e.target.value;

  if (activePaletteType === 'text') {
    textColorPalette[editingSwatchIndex] = newColor;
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

// Botão para remover destaque do marca-texto
const removeHlBtn = document.getElementById('remove-highlight-btn');
if (removeHlBtn) {
  removeHlBtn.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });

  removeHlBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    restoreSavedSelection();
    pushUndoState();

    const sel = window.getSelection();
    const multiSpans = editorCanvas.querySelectorAll('.ctrl-multi-selected');

    if (multiSpans.length > 0) {
      multiSpans.forEach(el => {
        el.style.backgroundColor = '';
        el.querySelectorAll('*').forEach(child => child.style.backgroundColor = '');
      });
    } else if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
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
          if (sel.containsNode(el, true)) {
            el.style.backgroundColor = '';
          }
        });
      }
    }

    if (colorPalettePopover) colorPalettePopover.style.display = 'none';
    scheduleAutoSave();
  });
}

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

document.addEventListener('click', (e) => {
  if (colorPalettePopover && !e.target.closest('#color-palette-popover') && !e.target.closest('.icon-only-color-btn')) {
    colorPalettePopover.style.display = 'none';
  }
});

/* ==========================================================================
   EDITOR DE TEXTO: PRESERVAÇÃO DE SELEÇÃO, TAMANHO DA FONTE E ESPAÇAMENTO
   ========================================================================== */
function saveCurrentSelection() {
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0 && editorCanvas.contains(sel.anchorNode)) {
    savedSelectionRange = sel.getRangeAt(0).cloneRange();
  }
}

function restoreSavedSelection() {
  if (!savedSelectionRange) return;
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(savedSelectionRange);
}

function pushUndoState() {
  const html = editorCanvas.innerHTML;
  if (undoStack.length === 0 || undoStack[undoStack.length - 1] !== html) {
    undoStack.push(html);
    if (undoStack.length > MAX_UNDO) undoStack.shift();
  }
}

function performUndo() {
  if (undoStack.length > 1) {
    undoStack.pop();
    editorCanvas.innerHTML = undoStack[undoStack.length - 1];
    rebindDynamicElements();
    scheduleAutoSave();
  }
}

function applyFormatting(callback) {
  pushUndoState();
  const multiSpans = editorCanvas.querySelectorAll('.ctrl-multi-selected');
  if (multiSpans.length > 0) {
    multiSpans.forEach(span => callback(span));
  } else {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
      const range = sel.getRangeAt(0);
      const span = document.createElement('span');
      try {
        range.surroundContents(span);
        callback(span);
      } catch (e) {
        const frag = range.extractContents();
        span.appendChild(frag);
        range.insertNode(span);
        callback(span);
      }
      sel.removeAllRanges();
      const newRange = document.createRange();
      newRange.selectNodeContents(span);
      sel.addRange(newRange);
      savedSelectionRange = newRange.cloneRange();
    }
  }
  scheduleAutoSave();
}

function applyFontSizeChange(newSizePx) {
  const size = Math.max(5, Math.min(120, parseInt(newSizePx, 10) || 15));
  document.getElementById('font-size-input').value = size;
  document.getElementById('ft-font-size-input').value = size;

  restoreSavedSelection();

  applyFormatting(el => {
    el.style.fontSize = size + 'px';
    el.style.lineHeight = '1.35';
    el.querySelectorAll('*').forEach(child => {
      if (child.style.fontSize) child.style.fontSize = size + 'px';
      child.style.lineHeight = '1.35';
    });

    const parentBlock = getClosestBlock(el);
    if (parentBlock && parentBlock !== editorCanvas) {
      parentBlock.style.lineHeight = '1.35';
    }
  });
}

const fontSizeInput = document.getElementById('font-size-input');
fontSizeInput?.addEventListener('mousedown', saveCurrentSelection);
fontSizeInput?.addEventListener('change', () => applyFontSizeChange(fontSizeInput.value));
fontSizeInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    applyFontSizeChange(fontSizeInput.value);
  }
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
  if (e.key === 'Enter') {
    e.preventDefault();
    applyFontSizeChange(ftFontSizeInput.value);
  }
});

document.getElementById('ft-font-dec-btn')?.addEventListener('mousedown', saveCurrentSelection);
document.getElementById('ft-font-dec-btn')?.addEventListener('click', () => {
  applyFontSizeChange((parseInt(ftFontSizeInput.value, 10) || 15) - 1);
});

document.getElementById('ft-font-inc-btn')?.addEventListener('mousedown', saveCurrentSelection);
document.getElementById('ft-font-inc-btn')?.addEventListener('click', () => {
  applyFontSizeChange((parseInt(ftFontSizeInput.value, 10) || 15) + 1);
});

document.querySelectorAll('[data-cmd]').forEach(btn => {
  btn.addEventListener('click', () => {
    const cmd = btn.getAttribute('data-cmd');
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
    scheduleAutoSave();
  });
});

document.getElementById('font-family-select')?.addEventListener('change', (e) => {
  applyFormatting(el => el.style.fontFamily = e.target.value);
});

function toggleTextCase() {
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

function renderPresetsSelect() {
  const sel = document.getElementById('preset-styles-select');
  if (!sel) return;
  sel.innerHTML = '<option value="">Estilos Salvos...</option>';
  presets.forEach((p, idx) => {
    const opt = document.createElement('option');
    opt.value = idx;
    opt.textContent = p.name;
    sel.appendChild(opt);
  });
}

document.getElementById('save-preset-btn')?.addEventListener('click', async () => {
  const name = prompt('Nome para este estilo pré-definido:');
  if (!name) return;
  const sel = window.getSelection();
  const node = sel && sel.anchorNode ? (sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode) : editorCanvas;
  const cs = window.getComputedStyle(node);

  const styleObj = {
    font: cs.fontFamily,
    size: parseInt(cs.fontSize, 10) || 15,
    bold: parseInt(cs.fontWeight, 10) >= 600 || cs.fontWeight === 'bold',
    italic: cs.fontStyle === 'italic',
    color: rgbToHex(cs.color)
  };

  const { data } = await sb.from('user_presets').insert({
    user_id: currentUser.id, name: name.trim(), style_json: styleObj
  }).select().single();

  if (data) {
    presets.push(data);
    renderPresetsSelect();
  }
});

document.getElementById('preset-styles-select')?.addEventListener('change', (e) => {
  const idx = e.target.value;
  if (idx === '') return;
  const p = presets[idx].style_json;
  applyFormatting(el => {
    el.style.fontFamily = p.font;
    el.style.fontSize = p.size + 'px';
    el.style.lineHeight = '1.35';
    el.style.fontWeight = p.bold ? 'bold' : 'normal';
    el.style.fontStyle = p.italic ? 'italic' : 'normal';
    el.style.color = p.color;
  });
  e.target.value = '';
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

  if (e.ctrlKey || e.metaKey) {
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

/* ==========================================================================
   MARCAÇÃO REDIMENSIONÁVEL, ALINHAMENTO, RECUO E LISTAS
   ========================================================================== */
function insertCalloutBox(bgColor, borderColor) {
  pushUndoState();
  const sel = window.getSelection();
  let selectedText = 'Texto destacado...';
  if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
    selectedText = sel.toString();
    sel.deleteFromDocument();
  }

  const box = document.createElement('div');
  box.className = 'callout-box';
  box.style.backgroundColor = bgColor;
  box.style.borderLeftColor = borderColor;
  box.innerHTML = `<p>${escapeHtml(selectedText)}</p>`;

  insertNodeAtCursor(box);
  const afterP = document.createElement('p');
  afterP.innerHTML = '<br>';
  box.after(afterP);
  scheduleAutoSave();
}

document.getElementById('insert-callout-btn')?.addEventListener('click', () => {
  const preset = document.getElementById('callout-preset-select').value.split('|');
  insertCalloutBox(preset[0], preset[1]);
});
document.getElementById('callout-custom-color')?.addEventListener('input', (e) => insertCalloutBox(e.target.value, '#334155'));
document.getElementById('ft-callout-btn')?.addEventListener('click', () => {
  const preset = document.getElementById('callout-preset-select').value.split('|');
  insertCalloutBox(preset[0], preset[1]);
  document.getElementById('floating-text-menu').style.display = 'none';
});

document.querySelectorAll('[data-align]').forEach(btn => {
  btn.addEventListener('click', () => {
    pushUndoState();
    const align = btn.getAttribute('data-align');
    const sel = window.getSelection();
    if (sel && sel.anchorNode) {
      const block = getClosestBlock(sel.anchorNode);
      if (block && block !== editorCanvas) {
        block.style.textAlign = align;
        if (align === 'center') { block.style.marginLeft = 'auto'; block.style.marginRight = 'auto'; }
        else if (align === 'right') { block.style.marginLeft = 'auto'; block.style.marginRight = '0'; }
        else { block.style.marginLeft = '0'; block.style.marginRight = 'auto'; }
      } else {
        document.execCommand('justify' + align.charAt(0).toUpperCase() + align.slice(1));
      }
    }
    scheduleAutoSave();
  });
});

function adjustParagraphIndent(deltaPx) {
  pushUndoState();
  const sel = window.getSelection();
  if (!sel || !sel.anchorNode) return;
  const block = getClosestBlock(sel.anchorNode);
  if (block && block !== editorCanvas) {
    const currentMargin = parseInt(block.style.marginLeft || '0', 10);
    block.style.marginLeft = Math.max(0, currentMargin + deltaPx) + 'px';
  }
  scheduleAutoSave();
}

document.getElementById('indent-btn')?.addEventListener('click', () => adjustParagraphIndent(32));
document.getElementById('outdent-btn')?.addEventListener('click', () => adjustParagraphIndent(-32));

editorCanvas.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') {
    e.preventDefault();
    adjustParagraphIndent(e.shiftKey ? -32 : 32);
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    performUndo();
  }
});

document.getElementById('list-symbol-select')?.addEventListener('change', (e) => {
  const sym = e.target.value;
  if (!sym) return;
  pushUndoState();

  const ul = document.createElement('ul');
  ul.className = 'custom-list';
  const li = document.createElement('li');
  const bullet = document.createElement('span');
  bullet.className = 'list-bullet-marker';
  bullet.contentEditable = 'false';
  bullet.textContent = sym === '1.' ? '1.' : sym;
  bullet.style.color = '#1976d2';
  bullet.style.fontSize = '15px';

  li.appendChild(bullet);
  li.appendChild(document.createTextNode(' Item da lista'));
  ul.appendChild(li);

  insertNodeAtCursor(ul);
  rebindDynamicElements();
  scheduleAutoSave();
  e.target.value = '';
});

document.getElementById('close-bullet-popover')?.addEventListener('click', () => bulletPopover.style.display = 'none');
document.querySelectorAll('.bullet-sym-opt').forEach(btn => {
  btn.addEventListener('click', () => {
    if (!activeBulletEl) return;
    pushUndoState();
    activeBulletEl.textContent = btn.getAttribute('data-sym');
    scheduleAutoSave();
  });
});
document.getElementById('bullet-color-input')?.addEventListener('input', (e) => {
  if (activeBulletEl) { activeBulletEl.style.color = e.target.value; scheduleAutoSave(); }
});
document.getElementById('bullet-size-input')?.addEventListener('input', (e) => {
  if (activeBulletEl) { activeBulletEl.style.fontSize = e.target.value + 'px'; scheduleAutoSave(); }
});

/* ==========================================================================
   TABELAS: REDIMENSIONAMENTO E MULTI-SELEÇÃO (CTRL+CLIQUE / ARRASTAR)
   ========================================================================== */
document.getElementById('insert-table-btn')?.addEventListener('click', () => {
  pushUndoState();
  const rows = parseInt(prompt('Número de linhas:', '3'), 10) || 3;
  const cols = parseInt(prompt('Número de colunas:', '3'), 10) || 3;

  const table = document.createElement('table');
  table.className = 'editor-table';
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
  scheduleAutoSave();
});

function setupTableInteractions(table) {
  table.querySelectorAll('td, th').forEach(cell => {
    if (!cell.querySelector('.col-resizer')) {
      const resizer = document.createElement('div');
      resizer.className = 'col-resizer';
      resizer.contentEditable = 'false';
      cell.appendChild(resizer);

      resizer.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const startX = e.pageX;
        const startWidth = cell.offsetWidth;
        const colIndex = cell.cellIndex;

        function onMouseMove(moveEvent) {
          const newWidth = Math.max(45, startWidth + (moveEvent.pageX - startX));
          Array.from(table.rows).forEach(row => {
            if (row.cells[colIndex]) row.cells[colIndex].style.width = newWidth + 'px';
          });
        }
        function onMouseUp() {
          document.removeEventListener('mousemove', onMouseMove);
          document.removeEventListener('mouseup', onMouseUp);
          scheduleAutoSave();
        }
        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
      });
    }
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
  } else if (!e.target.closest('#floating-table-menu')) {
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

document.getElementById('tbl-add-row-below')?.addEventListener('click', () => {
  if (!activeTable || !activeCell) return;
  pushUndoState();
  const rowIdx = activeCell.parentElement.rowIndex;
  const newRow = activeTable.insertRow(rowIdx + 1);
  const colCount = activeTable.rows[0].cells.length;
  for (let i = 0; i < colCount; i++) {
    const td = newRow.insertCell(i);
    td.style.width = activeTable.rows[0].cells[i].style.width || '140px';
    td.innerHTML = '<br>';
  }
  setupTableInteractions(activeTable);
  scheduleAutoSave();
});

document.getElementById('tbl-del-row')?.addEventListener('click', () => {
  if (!activeTable || !activeCell) return;
  pushUndoState();
  if (activeTable.rows.length > 1) activeTable.deleteRow(activeCell.parentElement.rowIndex);
  else { activeTable.remove(); document.getElementById('floating-table-menu').style.display = 'none'; }
  scheduleAutoSave();
});

document.getElementById('tbl-add-col-right')?.addEventListener('click', () => {
  if (!activeTable || !activeCell) return;
  pushUndoState();
  const colIdx = activeCell.cellIndex;
  Array.from(activeTable.rows).forEach(row => {
    const td = row.insertCell(colIdx + 1);
    td.style.width = '140px';
    td.innerHTML = '<br>';
  });
  setupTableInteractions(activeTable);
  scheduleAutoSave();
});

document.getElementById('tbl-del-col')?.addEventListener('click', () => {
  if (!activeTable || !activeCell) return;
  pushUndoState();
  const colIdx = activeCell.cellIndex;
  if (activeTable.rows[0].cells.length > 1) Array.from(activeTable.rows).forEach(row => row.deleteCell(colIdx));
  else { activeTable.remove(); document.getElementById('floating-table-menu').style.display = 'none'; }
  scheduleAutoSave();
});

document.getElementById('tbl-cell-bg')?.addEventListener('input', (e) => {
  const color = e.target.value;
  if (selectedCells.size > 0) selectedCells.forEach(c => c.style.backgroundColor = color);
  else if (activeCell) activeCell.style.backgroundColor = color;
  scheduleAutoSave();
});

document.getElementById('tbl-del-table')?.addEventListener('click', () => {
  if (!activeTable) return;
  pushUndoState();
  activeTable.remove();
  document.getElementById('floating-table-menu').style.display = 'none';
  scheduleAutoSave();
});

/* ==========================================================================
   UPLOAD AUTOMÁTICO DE IMAGENS COLADAS (CTRL+V) NO SUPABASE STORAGE
   ========================================================================== */
editorCanvas.addEventListener('paste', async (e) => {
  const items = (e.clipboardData || e.originalEvent.clipboardData)?.items;
  if (!items) return;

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
      scheduleAutoSave();
      return;
    }
  }
});

function createResizableImage(src) {
  const wrapper = document.createElement('div');
  wrapper.className = 'resizable-img-wrapper';
  wrapper.contentEditable = 'false';
  wrapper.style.width = '360px';

  const img = document.createElement('img');
  img.src = src;
  wrapper.appendChild(img);

  ['nw', 'ne', 'sw', 'se'].forEach(pos => {
    const handle = document.createElement('div');
    handle.className = `img-handle ${pos}`;
    wrapper.appendChild(handle);
  });

  insertNodeAtCursor(wrapper);
  setupImageResizer(wrapper);
}

function setupImageResizer(wrapper) {
  wrapper.addEventListener('click', (e) => {
    e.stopPropagation();
    editorCanvas.querySelectorAll('.resizable-img-wrapper').forEach(w => w.classList.remove('selected'));
    wrapper.classList.add('selected');
  });

  wrapper.querySelectorAll('.img-handle').forEach(handle => {
    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startWidth = wrapper.offsetWidth;
      const isLeft = handle.classList.contains('nw') || handle.classList.contains('sw');

      function onMouseMove(moveEvent) {
        const delta = isLeft ? (startX - moveEvent.clientX) : (moveEvent.clientX - startX);
        wrapper.style.width = Math.max(60, startWidth + delta) + 'px';
      }
      function onMouseUp() {
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        scheduleAutoSave();
      }
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    });
  });
}

/* ==========================================================================
   MINI MENUS FLUTUANTES, REBIND E AUTO-SAVE COM DEBOUNCE
   ========================================================================== */
function updateFloatingTextMenu() {
  const menu = document.getElementById('floating-text-menu');
  const sel = window.getSelection();
  const hasMulti = editorCanvas.querySelectorAll('.ctrl-multi-selected').length > 0;

  if ((sel && sel.rangeCount > 0 && !sel.isCollapsed && editorCanvas.contains(sel.anchorNode)) || hasMulti) {
    const rect = hasMulti
      ? editorCanvas.querySelector('.ctrl-multi-selected').getBoundingClientRect()
      : sel.getRangeAt(0).getBoundingClientRect();

    if (menu.style.display !== 'flex') {
      menu.style.top = Math.max(52, rect.top - 46) + 'px';
      menu.style.left = Math.max(16, rect.left) + 'px';
    }
    menu.style.display = 'flex';
  } else if (!document.activeElement.closest('#floating-text-menu')) {
    menu.style.display = 'none';
  }
}

function makeMenuDraggable(menuEl, handleEl) {
  if (!menuEl || !handleEl) return;
  let isDragging = false, offsetX = 0, offsetY = 0;
  handleEl.addEventListener('mousedown', (e) => {
    isDragging = true;
    offsetX = e.clientX - menuEl.offsetLeft;
    offsetY = e.clientY - menuEl.offsetTop;
    e.preventDefault();
  });
  document.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    menuEl.style.left = (e.clientX - offsetX) + 'px';
    menuEl.style.top = (e.clientY - offsetY) + 'px';
  });
  document.addEventListener('mouseup', () => isDragging = false);
}

makeMenuDraggable(document.getElementById('floating-text-menu'), document.getElementById('floating-text-drag'));
makeMenuDraggable(document.getElementById('floating-table-menu'), document.getElementById('floating-table-drag'));

function rebindDynamicElements() {
  editorCanvas.querySelectorAll('.editor-table').forEach(setupTableInteractions);
  editorCanvas.querySelectorAll('.resizable-img-wrapper').forEach(setupImageResizer);
  editorCanvas.querySelectorAll('.list-bullet-marker').forEach(bullet => {
    bullet.onclick = (e) => {
      e.stopPropagation();
      activeBulletEl = bullet;
      const rect = bullet.getBoundingClientRect();
      bulletPopover.style.display = 'flex';
      bulletPopover.style.top = (rect.bottom + 4) + 'px';
      bulletPopover.style.left = rect.left + 'px';
      document.getElementById('bullet-color-input').value = rgbToHex(bullet.style.color || '#1976d2');
      document.getElementById('bullet-size-input').value = parseInt(bullet.style.fontSize || '15', 10);
    };
  });
}

function insertNodeAtCursor(node) {
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0 && editorCanvas.contains(sel.anchorNode)) {
    const range = sel.getRangeAt(0);
    range.collapse(false);
    range.insertNode(node);
  } else {
    editorCanvas.appendChild(node);
  }
}

function getClosestBlock(node) {
  let curr = node.nodeType === 3 ? node.parentElement : node;
  while (curr && curr !== editorCanvas) {
    if (['P', 'DIV', 'H1', 'H2', 'H3', 'LI', 'BLOCKQUOTE'].includes(curr.tagName)) return curr;
    curr = curr.parentElement;
  }
  return null;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[m]);
}

function rgbToHex(rgb) {
  if (!rgb || rgb.startsWith('#')) return rgb || '#000000';
  const res = rgb.match(/\d+/g);
  if (!res) return '#000000';
  return '#' + res.slice(0, 3).map(x => parseInt(x, 10).toString(16).padStart(2, '0')).join('');
}

let saveTimer = null;
function scheduleAutoSave() {
  setSyncStatus('saving', 'Alterações pendentes...');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveCurrentPageToSupabase(), 800);
}

editorCanvas.addEventListener('input', () => {
  pushUndoState();
  scheduleAutoSave();
});
document.getElementById('page-title-input')?.addEventListener('input', scheduleAutoSave);
document.getElementById('undo-btn')?.addEventListener('click', performUndo);

// Inicializa
initAuth();
