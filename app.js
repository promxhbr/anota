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

// Paletas de 6 cores persistentes no Supabase (user_presets)
const DEFAULT_TEXT_COLORS = ['#1c1b1f', '#d32f2f', '#1976d2', '#2e7d32', '#ed6c02', '#7b1fa2'];
const DEFAULT_HIGHLIGHT_COLORS = ['#fef08a', '#bbf7d0', '#bfdbfe', '#fecdd3', '#e9d5ff', '#fed7aa'];
let textColorPalette = [...DEFAULT_TEXT_COLORS];
let highlightColorPalette = [...DEFAULT_HIGHLIGHT_COLORS];
let textPaletteRowId = null;
let highlightPaletteRowId = null;
let activePaletteType = null;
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

// Controle de Marcadores de Lista
let activeBulletEl = null;
let selectedBullets = [];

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

  presets = allPresets.filter(p => !p.name.startsWith('__SYS_') && !p.name.startsWith('__CALLOUT__'));
  calloutPresets = allPresets.filter(p => p.name.startsWith('__CALLOUT__'));

  // Cria destaques padrão iniciais caso o usuário ainda não tenha nenhum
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

  renderStylesList();
  renderCalloutsList();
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
  clone.querySelectorAll('.bullet-selected').forEach(el => el.classList.remove('bullet-selected'));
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
   ÁRVORE DE CADERNOS + SEÇÕES EXPANSÍVEIS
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
   PALETA DE 6 CORES (TEXTO E MARCA-TEXTO)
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
  closeAllPopovers();
  const rect = anchorBtn.getBoundingClientRect();
  popoverEl.style.display = 'flex';
  popoverEl.style.top = (rect.bottom + 6) + 'px';
  popoverEl.style.left = Math.min(window.innerWidth - 250, Math.max(10, rect.left)) + 'px';
}

function openColorPalettePopover(type, anchorBtn) {
  saveCurrentSelection();
  activePaletteType = type;
  isEditingPalette = false;
  paletteEditHint.style.display = 'none';
  document.getElementById('toggle-edit-palette-btn').textContent = '✎ Editar';

  if (type === 'text') {
    palettePopoverTitle.textContent = 'Cor do Texto';
    paletteActionsRow.style.display = 'none';
  } else {
    palettePopoverTitle.textContent = 'Marca-Texto';
    paletteActionsRow.style.display = 'block';
  }

  renderPaletteSwatches();
  positionPopoverBelow(colorPalettePopover, anchorBtn);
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
  if (activePaletteType === 'text') textColorPalette[editingSwatchIndex] = newColor;
  else highlightColorPalette[editingSwatchIndex] = newColor;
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
document.getElementById('remove-highlight-btn')?.addEventListener('mousedown', (e) => {
  e.preventDefault();
  e.stopPropagation();
});

document.getElementById('remove-highlight-btn')?.addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  restoreSavedSelection();
  pushUndoState();

  if (selectedCells.size > 0) {
    selectedCells.forEach(cell => {
      cell.querySelectorAll('*').forEach(child => child.style.backgroundColor = '');
    });
  } else {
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
          if (sel.containsNode(el, true)) el.style.backgroundColor = '';
        });
      }
    }
  }

  colorPalettePopover.style.display = 'none';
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
   BOTÃO ÚNICO DE ESTILOS: LISTAR, APLICAR, CRIAR (+), EDITAR E EXCLUIR (X)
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
   BOTÃO ÚNICO DE DESTAQUE: LISTAR, APLICAR, CRIAR (+), EDITAR E EXCLUIR (X)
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

function insertCustomCalloutBox(label, bgColor, showTitle) {
  pushUndoState();
  const sel = window.getSelection();
  let selectedText = 'Texto destacado...';
  if (sel && sel.rangeCount > 0 && !sel.isCollapsed && editorCanvas.contains(sel.anchorNode)) {
    selectedText = sel.toString();
    sel.deleteFromDocument();
  }

  const darkerTone = darkenHexColor(bgColor, 45);
  const box = document.createElement('div');
  box.className = 'callout-box';
  box.style.backgroundColor = bgColor;
  box.style.borderLeftColor = darkerTone;

  if (showTitle && label) {
    const badge = document.createElement('span');
    badge.className = 'callout-badge-title';
    badge.style.color = darkerTone;
    badge.textContent = label;
    box.appendChild(badge);
  }

  const p = document.createElement('p');
  p.style.margin = '0';
  p.textContent = selectedText;
  box.appendChild(p);

  insertNodeAtCursor(box);
  const afterP = document.createElement('p');
  afterP.innerHTML = '<br>';
  box.after(afterP);
  scheduleAutoSave();
}

/* ==========================================================================
   BOTÃO ÚNICO DE LISTA + SELEÇÃO EM LOTE DE MARCADORES + TAB PARÁGRAFO INTEIRO
   ========================================================================== */
const listPopover = document.getElementById('list-popover');

document.getElementById('list-menu-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  saveCurrentSelection();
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
    convertSelectionToCustomList(sym);
    listPopover.style.display = 'none';
  });
});

function convertSelectionToCustomList(sym) {
  pushUndoState();
  const sel = window.getSelection();

  const ul = document.createElement('ul');
  ul.className = 'custom-list';

  if (sel && sel.rangeCount > 0 && !sel.isCollapsed && editorCanvas.contains(sel.anchorNode)) {
    const range = sel.getRangeAt(0);
    const rawText = sel.toString();
    const lines = rawText.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
    range.deleteContents();

    if (lines.length === 0) lines.push('Item da lista');
    lines.forEach((lineText, idx) => {
      const li = createListItemElement(sym === '1.' ? `${idx + 1}.` : sym, lineText);
      ul.appendChild(li);
    });
    range.insertNode(ul);
  } else {
    const block = sel && sel.anchorNode ? getClosestBlock(sel.anchorNode) : null;
    if (block && block !== editorCanvas && block.tagName !== 'LI') {
      const text = block.textContent.trim() || 'Item da lista';
      const li = createListItemElement(sym === '1.' ? '1.' : sym, text);
      ul.appendChild(li);
      block.replaceWith(ul);
    } else {
      const li = createListItemElement(sym === '1.' ? '1.' : sym, 'Item da lista');
      ul.appendChild(li);
      insertNodeAtCursor(ul);
    }
  }

  rebindDynamicElements();
  scheduleAutoSave();
}

function createListItemElement(symbolText, textContent) {
  const li = document.createElement('li');
  const bullet = document.createElement('span');
  bullet.className = 'list-bullet-marker';
  bullet.contentEditable = 'false';
  bullet.textContent = symbolText;
  bullet.style.color = '#1976d2';
  bullet.style.fontSize = '15px';

  li.appendChild(bullet);
  li.appendChild(document.createTextNode(' ' + textContent));
  return li;
}

function clearBulletSelections() {
  editorCanvas.querySelectorAll('.bullet-selected').forEach(b => b.classList.remove('bullet-selected'));
  selectedBullets = [];
  activeBulletEl = null;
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
    scheduleAutoSave();
  });
});

document.getElementById('bullet-color-input')?.addEventListener('input', (e) => {
  const targets = selectedBullets.length > 0 ? selectedBullets : (activeBulletEl ? [activeBulletEl] : []);
  if (targets.length === 0) return;
  targets.forEach(b => b.style.color = e.target.value);
  scheduleAutoSave();
});

document.getElementById('bullet-size-input')?.addEventListener('input', (e) => {
  const targets = selectedBullets.length > 0 ? selectedBullets : (activeBulletEl ? [activeBulletEl] : []);
  if (targets.length === 0) return;
  const px = Math.max(8, Math.min(48, parseInt(e.target.value, 10) || 15)) + 'px';
  targets.forEach(b => b.style.fontSize = px);
  scheduleAutoSave();
});

/* ==========================================================================
   EDITOR DE TEXTO: PRESERVAÇÃO DE SELEÇÃO, CÉLULAS DE TABELA E RECUO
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

// Aplica formatação tanto em seleção de texto quanto em uma ou mais células selecionadas da tabela
function applyFormatting(callback) {
  pushUndoState();

  if (selectedCells.size > 0) {
    selectedCells.forEach(cell => {
      callback(cell);
      cell.querySelectorAll('*').forEach(child => {
        if (!child.classList.contains('col-resizer')) callback(child);
      });
    });
    scheduleAutoSave();
    return;
  }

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
    } else if (activeCell && activeTable && activeTable.contains(activeCell)) {
      callback(activeCell);
    }
  }
  scheduleAutoSave();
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
      if (!child.classList.contains('col-resizer')) {
        if (child.style.fontSize) child.style.fontSize = size + 'px';
        child.style.lineHeight = '1.35';
      }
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

document.querySelectorAll('[data-cmd]').forEach(btn => {
  btn.addEventListener('click', () => {
    const cmd = btn.getAttribute('data-cmd');

    if (selectedCells.size > 0) {
      pushUndoState();
      selectedCells.forEach(cell => {
        if (cmd === 'bold') cell.style.fontWeight = cell.style.fontWeight === 'bold' ? 'normal' : 'bold';
        if (cmd === 'italic') cell.style.fontStyle = cell.style.fontStyle === 'italic' ? 'normal' : 'italic';
        if (cmd === 'underline') cell.style.textDecoration = cell.style.textDecoration === 'underline' ? 'none' : 'underline';
      });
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
    scheduleAutoSave();
  });
});

document.getElementById('font-family-select')?.addEventListener('change', (e) => {
  applyFormatting(el => el.style.fontFamily = e.target.value);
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

/* ==========================================================================
   ALINHAMENTO E RECUO (MOVIMENTA PARÁGRAFO INTEIRO DA LISTA)
   ========================================================================== */
document.querySelectorAll('[data-align]').forEach(btn => {
  btn.addEventListener('click', () => {
    pushUndoState();
    const align = btn.getAttribute('data-align');

    if (selectedCells.size > 0) {
      selectedCells.forEach(cell => cell.style.textAlign = align);
      scheduleAutoSave();
      return;
    }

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
  if (!sel || sel.rangeCount === 0) return;

  const range = sel.getRangeAt(0);
  const targetBlocks = new Set();

  // Coleta todos os itens de lista (<li>) ou blocos abrangidos pela seleção
  editorCanvas.querySelectorAll('li, p, div, h1, h2, h3, blockquote').forEach(el => {
    if (el !== editorCanvas && !el.classList.contains('callout-box') && !el.classList.contains('col-resizer')) {
      if (sel.containsNode(el, true)) {
        targetBlocks.add(el);
      }
    }
  });

  if (targetBlocks.size === 0) {
    const singleBlock = getClosestBlock(range.startContainer);
    if (singleBlock && singleBlock !== editorCanvas) targetBlocks.add(singleBlock);
  }

  // Se selecionou todos os itens de uma <ul>, movimenta a lista inteira uniformemente
  targetBlocks.forEach(block => {
    if (block.tagName === 'LI' && block.parentElement?.classList.contains('custom-list')) {
      const currentMargin = parseInt(block.style.marginLeft || '0', 10);
      block.style.marginLeft = Math.max(0, currentMargin + deltaPx) + 'px';
    } else if (!block.closest('li')) {
      const currentMargin = parseInt(block.style.marginLeft || '0', 10);
      block.style.marginLeft = Math.max(0, currentMargin + deltaPx) + 'px';
    }
  });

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

/* ==========================================================================
   TABELAS: REDIMENSIONAMENTO, MULTI-SELEÇÃO E BOTÕES DE LINHA/COLUNA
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

// Adicionar Linha Acima
document.getElementById('tbl-add-row-above')?.addEventListener('click', () => {
  if (!activeTable || !activeCell) return;
  pushUndoState();
  const rowIdx = activeCell.parentElement.rowIndex;
  const newRow = activeTable.insertRow(rowIdx);
  const colCount = activeTable.rows[rowIdx + 1]?.cells.length || activeTable.rows[0].cells.length;
  for (let i = 0; i < colCount; i++) {
    const td = newRow.insertCell(i);
    td.style.width = activeTable.rows[0].cells[i]?.style.width || '140px';
    td.innerHTML = '<br>';
  }
  setupTableInteractions(activeTable);
  scheduleAutoSave();
});

// Adicionar Linha Abaixo
document.getElementById('tbl-add-row-below')?.addEventListener('click', () => {
  if (!activeTable || !activeCell) return;
  pushUndoState();
  const rowIdx = activeCell.parentElement.rowIndex;
  const newRow = activeTable.insertRow(rowIdx + 1);
  const colCount = activeTable.rows[0].cells.length;
  for (let i = 0; i < colCount; i++) {
    const td = newRow.insertCell(i);
    td.style.width = activeTable.rows[0].cells[i]?.style.width || '140px';
    td.innerHTML = '<br>';
  }
  setupTableInteractions(activeTable);
  scheduleAutoSave();
});

// Adicionar Coluna à Esquerda
document.getElementById('tbl-add-col-left')?.addEventListener('click', () => {
  if (!activeTable || !activeCell) return;
  pushUndoState();
  const colIdx = activeCell.cellIndex;
  Array.from(activeTable.rows).forEach(row => {
    const td = row.insertCell(colIdx);
    td.style.width = '140px';
    td.innerHTML = '<br>';
  });
  setupTableInteractions(activeTable);
  scheduleAutoSave();
});

// Adicionar Coluna à Direita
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

// Excluir Linha
document.getElementById('tbl-del-row')?.addEventListener('click', () => {
  if (!activeTable || !activeCell) return;
  pushUndoState();
  if (activeTable.rows.length > 1) activeTable.deleteRow(activeCell.parentElement.rowIndex);
  else { activeTable.remove(); document.getElementById('floating-table-menu').style.display = 'none'; }
  scheduleAutoSave();
});

// Excluir Coluna
document.getElementById('tbl-del-col')?.addEventListener('click', () => {
  if (!activeTable || !activeCell) return;
  pushUndoState();
  const colIdx = activeCell.cellIndex;
  if (activeTable.rows[0].cells.length > 1) Array.from(activeTable.rows).forEach(row => row.deleteCell(colIdx));
  else { activeTable.remove(); document.getElementById('floating-table-menu').style.display = 'none'; }
  scheduleAutoSave();
});

// Cor de Fundo da Célula
document.getElementById('tbl-cell-bg')?.addEventListener('input', (e) => {
  const color = e.target.value;
  if (selectedCells.size > 0) selectedCells.forEach(c => c.style.backgroundColor = color);
  else if (activeCell) activeCell.style.backgroundColor = color;
  scheduleAutoSave();
});

// Excluir Tabela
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
   MINI MENUS FLUTUANTES, REBIND DE MARCADORES E AUTO-SAVE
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

  // 1º clique seleciona o marcador; 2º clique no mesmo marcador seleciona toda a lista
  editorCanvas.querySelectorAll('.list-bullet-marker').forEach(bullet => {
    bullet.onclick = (e) => {
      e.stopPropagation();
      const parentUl = bullet.closest('ul.custom-list');

      if (activeBulletEl === bullet && selectedBullets.length === 1 && parentUl) {
        selectedBullets = Array.from(parentUl.querySelectorAll('.list-bullet-marker'));
        selectedBullets.forEach(b => b.classList.add('bullet-selected'));
        document.getElementById('bullet-popover-title').textContent = `Editar Todos (${selectedBullets.length})`;
      } else {
        clearBulletSelections();
        activeBulletEl = bullet;
        bullet.classList.add('bullet-selected');
        selectedBullets = [bullet];
        document.getElementById('bullet-popover-title').textContent = 'Editar Símbolo';
      }

      const rect = bullet.getBoundingClientRect();
      bulletPopover.style.display = 'flex';
      bulletPopover.style.top = (rect.bottom + 4) + 'px';
      bulletPopover.style.left = rect.left + 'px';
      document.getElementById('bullet-color-input').value = rgbToHex(bullet.style.color || '#1976d2');
      document.getElementById('bullet-size-input').value = parseInt(bullet.style.fontSize || '15', 10);
    };
  });
}

// Fecha popovers ao clicar fora
document.addEventListener('click', (e) => {
  if (!e.target.closest('.custom-popover') &&
      !e.target.closest('.icon-only-color-btn') &&
      !e.target.closest('#styles-menu-btn') &&
      !e.target.closest('#callouts-menu-btn') &&
      !e.target.closest('#list-menu-btn') &&
      !e.target.closest('.list-bullet-marker')) {
    closeAllPopovers();
    clearBulletSelections();
  }
});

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
