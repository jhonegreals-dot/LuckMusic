(() => {
  'use strict';
  const DB_NAME = 'LuckMusicDB';
  const DB_VERSION = 1;
  const TRACK_STORE = 'tracks';
  const audio = document.getElementById('audio');
  const $ = (id) => document.getElementById(id);
  const state = {
    tracks: [], favorites: [], playlists: [], recent: [], view: 'all', currentId: null,
    shuffle: false, repeat: 'off', sort: 'name', accent: 'orange', autoNext: true,
    showAll: true, sleepTimerId: null, sleepDeadline: null, pendingPlaylistTrack: null,
    currentUrl: null, toastTimer: null
  };
  let db;

  function openDB() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) { reject(new Error('IndexedDB غير متوفر فهاد المتصفح')); return; }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(TRACK_STORE)) database.createObjectStore(TRACK_STORE, { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('تعذر فتح قاعدة البيانات'));
    });
  }
  function txStore(mode = 'readonly') { return db.transaction(TRACK_STORE, mode).objectStore(TRACK_STORE); }
  function dbGetAll() {
    return new Promise((resolve, reject) => {
      const req = txStore().getAll(); req.onsuccess = () => resolve(req.result || []); req.onerror = () => reject(req.error);
    });
  }
  function dbPut(track) {
    return new Promise((resolve, reject) => {
      const req = txStore('readwrite').put(track); req.onsuccess = () => resolve(); req.onerror = () => reject(req.error);
    });
  }
  function dbDelete(id) {
    return new Promise((resolve, reject) => {
      const req = txStore('readwrite').delete(id); req.onsuccess = () => resolve(); req.onerror = () => reject(req.error);
    });
  }
  function dbClear() {
    return new Promise((resolve, reject) => {
      const req = txStore('readwrite').clear(); req.onsuccess = () => resolve(); req.onerror = () => reject(req.error);
    });
  }
  function loadMeta() {
    try {
      const saved = JSON.parse(localStorage.getItem('luckmusic-meta') || '{}');
      state.favorites = Array.isArray(saved.favorites) ? saved.favorites : [];
      state.playlists = Array.isArray(saved.playlists) ? saved.playlists : [];
      state.recent = Array.isArray(saved.recent) ? saved.recent : [];
      state.currentId = saved.currentId || null;
      state.shuffle = !!saved.shuffle;
      state.repeat = ['off', 'all', 'one'].includes(saved.repeat) ? saved.repeat : 'off';
      state.sort = saved.sort === 'added' ? 'added' : 'name';
      state.accent = ['orange','purple','blue','green'].includes(saved.accent) ? saved.accent : 'orange';
      state.autoNext = saved.autoNext !== false;
      state.showAll = saved.showAll !== false;
    } catch (e) { console.warn('Could not read saved settings', e); }
  }
  function saveMeta() {
    const meta = {
      favorites: state.favorites, playlists: state.playlists, recent: state.recent.slice(0, 60),
      currentId: state.currentId, shuffle: state.shuffle, repeat: state.repeat,
      sort: state.sort, accent: state.accent, autoNext: state.autoNext, showAll: state.showAll
    };
    try { localStorage.setItem('luckmusic-meta', JSON.stringify(meta)); }
    catch (e) { showToast('تعذر حفظ الإعدادات. مساحة التخزين قد تكون ممتلئة.'); }
  }
  function showToast(message) {
    const el = $('toast'); el.textContent = message; el.classList.add('show');
    clearTimeout(state.toastTimer); state.toastTimer = setTimeout(() => el.classList.remove('show'), 2700);
  }
  function safeText(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
    const m = Math.floor(seconds / 60), s = Math.floor(seconds % 60);
    return `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
  }
  function currentTrack() { return state.tracks.find(t => t.id === state.currentId) || null; }
  function updateNowPlayingCard() {
    const track = currentTrack() || state.tracks.find(t => state.recent.includes(t.id)) || null;
    const card = $('continueCard');
    if (!track) { card.hidden = true; return; }
    card.hidden = false;
    $('continueTitle').textContent = track.name;
    $('continueArtist').textContent = track.artist || 'فنان غير معروف';
    $('nowPlayingTitle').textContent = track.name;
    $('nowPlayingArtist').textContent = track.artist || 'فنان غير معروف';
    $('continuePlay').textContent = state.currentId === track.id && window.AndroidMusic ? (window.__luckNativePlaying ? 'Ⅱ' : '▶') : '▶';
    $('largePlayBtn').textContent = window.AndroidMusic && window.__luckNativePlaying ? 'Ⅱ' : '▶';
    $('favoriteCurrentBtn').textContent = state.currentId && state.favorites.includes(state.currentId) ? '♥' : '♡';
    $('largeFavoriteBtn').textContent = state.currentId && state.favorites.includes(state.currentId) ? '♥ فالمفضلة' : '♡ المفضلة';
  }
  function openNowPlaying() { if (!state.currentId && state.recent.length) state.currentId = state.recent[0]; updateNowPlayingCard(); $('nowPlayingModal').hidden = false; }
  function trackForNative(track) { return { id: track.id, uri: track.nativeUri, title: track.name, artist: track.artist || 'فنان غير معروف', album: track.album || '', artUri: track.artUri || '' }; }
  function isNativeCurrent() { const t = currentTrack(); return !!(window.AndroidMusic && t && t.source === 'android'); }

  function trackName(fileName) { return fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || fileName; }
  function idForFile(file) { return `${file.name}::${file.size}::${file.lastModified}`; }
  function isAudio(file) { return (file.type && file.type.startsWith('audio/')) || /\.(mp3|m4a|aac|wav|ogg|flac|opus|oga|wma)$/i.test(file.name); }
  function selectedList() {
    let list = [...state.tracks];
    if (state.view === 'favorites') list = list.filter(t => state.favorites.includes(t.id));
    if (state.view === 'recent') list = state.recent.map(id => list.find(t => t.id === id)).filter(Boolean);
    if (state.view.startsWith('playlist:')) {
      const pl = state.playlists.find(p => p.id === state.view.slice(9));
      list = pl ? pl.trackIds.map(id => list.find(t => t.id === id)).filter(Boolean) : [];
    }
    const query = $('searchInput').value.trim().toLowerCase();
    if (query) list = list.filter(t => `${t.name} ${t.fileName} ${t.artist || ''} ${t.album || ''}`.toLowerCase().includes(query));
    if (state.sort === 'added') list.sort((a,b) => b.addedAt - a.addedAt);
    else list.sort((a,b) => a.name.localeCompare(b.name, 'ar'));
    return list;
  }
  function renderCounts() {
    $('allCount').textContent = state.tracks.length;
    $('favCount').textContent = state.favorites.filter(id => state.tracks.some(t => t.id === id)).length;
  }
  function setView(view) {
    state.view = view;
    document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    document.querySelectorAll('.bottom-item[data-view]').forEach(b => b.classList.toggle('selected', b.dataset.view === view));
    const names = { all:'كل الأغاني', recent:'الأغاني الأخيرة', favorites:'المفضلة', playlists:'قوائم التشغيل' };
    $('listTitle').textContent = names[view] || (state.playlists.find(p => `playlist:${p.id}` === view)?.name || 'قائمة التشغيل');
    $('newPlaylistBtn').hidden = view === 'playlists' || view.startsWith('playlist:');
    render();
  }
  function renderPlaylists() {
    const strip = $('playlistStrip');
    strip.innerHTML = '';
    const pls = state.playlists;
    if (!pls.length || state.view === 'playlists' || state.view.startsWith('playlist:')) { strip.hidden = true; return; }
    strip.hidden = false;
    pls.forEach(pl => {
      const count = pl.trackIds.filter(id => state.tracks.some(t => t.id === id)).length;
      const card = document.createElement('div'); card.className = 'playlist-card';
      card.innerHTML = `<button type="button" aria-label="فتح ${safeText(pl.name)}"><span class="pl-icon">♫</span><strong>${safeText(pl.name)}</strong><small>${count} أغنية</small></button>`;
      card.querySelector('button').addEventListener('click', () => setView(`playlist:${pl.id}`));
      strip.appendChild(card);
    });
  }
  function render() {
    renderCounts(); renderPlaylists(); updateNowPlayingCard();
    if (state.view === 'playlists') { renderPlaylistView(); return; }
    let list = selectedList();
    if (!state.showAll) list = list.filter(track => !track.fileName.startsWith('.'));
    const container = $('songList'); container.innerHTML = '';
    if (!list.length) {
      const title = state.view === 'favorites' ? 'مازال ما زدتي حتى أغنية للمفضلة' : state.view === 'playlists' ? 'ما عندك حتى قائمة تشغيل' : state.view.startsWith('playlist:') ? 'هاد القائمة ما فيهاش أغاني' : 'المكتبة مازال خاوية';
      const hint = state.view === 'all' ? 'زيد أغاني الهاتف دفعة وحدة باش تبان هنا.' : 'اختار أغاني أو أنشئ قائمة باش تلقاها هنا.';
      container.innerHTML = `<div class="empty-state"><div class="empty-icon">♫</div><h3>${title}</h3><p>${hint}</p><button class="primary-btn" id="emptyAction">${state.view === 'all' ? 'اختار الأغاني' : 'قائمة جديدة'}</button></div>`;
      $('emptyAction').addEventListener('click', () => state.view === 'all' ? $('audioInput').click() : createPlaylist());
      return;
    }
    list.forEach((track, index) => {
      const row = document.createElement('article'); row.className = 'song-row';
      const liked = state.favorites.includes(track.id);
      const colors = ['','c2','c3','c4','c5'];
      const color = colors[index % colors.length];
      row.innerHTML = `<div class="song-art ${color}">♫</div><div class="song-meta"><strong>${safeText(track.name)}</strong><small>${safeText(track.fileName)}</small></div><div class="row-actions"><button class="mini-action ${liked?'liked':''}" data-action="favorite" title="المفضلة">${liked?'♥':'♡'}</button><button class="mini-action" data-action="add" title="زيد لقائمة">＋</button><button class="mini-action more" data-action="more" title="اختيارات">⋯</button></div>`;
      row.addEventListener('click', e => { if (e.target.closest('button')) return; playTrack(track.id); });
      row.querySelector('[data-action="favorite"]').addEventListener('click', () => toggleFavorite(track.id));
      row.querySelector('[data-action="add"]').addEventListener('click', () => openAddToPlaylist(track.id));
      row.querySelector('[data-action="more"]').addEventListener('click', () => showTrackActions(track));
      if (state.currentId === track.id) row.style.borderColor = 'rgba(255,139,61,.3)';
      container.appendChild(row);
    });
  }
  function showTrackActions(track) {
    const choice = prompt(`اختار إجراء على: ${track.name}\n1 = تشغيل\n2 = زيد للمفضلة\n3 = زيد لقائمة تشغيل\n4 = حذف من المكتبة`);
    if (choice === '1') playTrack(track.id);
    else if (choice === '2') toggleFavorite(track.id);
    else if (choice === '3') openAddToPlaylist(track.id);
    else if (choice === '4') removeTrack(track.id);
  }
  async function handleFiles(fileList) {
    const files = Array.from(fileList || []).filter(isAudio);
    if (!files.length) { showToast('ما لقيتش ملفات صوتية في الاختيار.'); return; }
    let added = 0, skipped = 0;
    for (const file of files) {
      const id = idForFile(file);
      if (state.tracks.some(t => t.id === id)) { skipped++; continue; }
      try {
        await dbPut({ id, name: trackName(file.name), fileName: file.name, size: file.size, type: file.type || 'audio/mpeg', lastModified: file.lastModified, addedAt: Date.now(), blob: file });
        state.tracks.push({ id, name: trackName(file.name), fileName: file.name, size: file.size, type: file.type || 'audio/mpeg', lastModified: file.lastModified, addedAt: Date.now() });
        added++;
      } catch (e) { console.warn(e); showToast('ما قدرناش نحفظو بعض الملفات. المساحة قد تكون ممتلئة.'); break; }
    }
    if (state.sort === 'added') state.tracks.sort((a,b) => b.addedAt-a.addedAt);
    render();
    showToast(added ? `تزادو ${added} أغنية للمكتبة${skipped ? `، وتجاهلنا ${skipped} مكررة` : ''}.` : `ما تزادت حتى أغنية. ${skipped} مكررة.`);
  }
  async function playTrack(id) {
    const track = state.tracks.find(t => t.id === id);
    if (!track) { showToast('هاد الأغنية ما بقاتش فالمكتبة.'); return; }
    if (track.source === 'android' && window.AndroidMusic) {
      let queue = selectedList().filter(t => t.source === 'android' && t.nativeUri);
      if (!queue.some(t => t.id === id)) queue = state.tracks.filter(t => t.source === 'android' && t.nativeUri);
      const index = queue.findIndex(t => t.id === id);
      if (index < 0) { showToast('تعذر تجهيز قائمة التشغيل.'); return; }
      const payload = queue.map(trackForNative);
      window.AndroidMusic.playQueue(JSON.stringify(payload), index);
      state.currentId = id;
      state.recent = [id, ...state.recent.filter(x => x !== id)].slice(0,60);
      saveMeta(); updateCurrentFavorite(); render();
      $('currentTitle').textContent = track.name; $('currentArtist').textContent = track.artist || 'فنان غير معروف';
      $('playerStatus').textContent = 'دابا كتسمع'; $('playBtn').textContent = 'Ⅱ';
      return;
    }
    try {
      if (window.AndroidMusic) window.AndroidMusic.stopPlayback();
      audio.pause();
      const record = await new Promise((resolve,reject) => { const req = txStore().get(id); req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error); });
      if (!record) { showToast('ما لقيناش ملف الأغنية. دير تحديث للمكتبة.'); return; }
      if (state.currentUrl) { URL.revokeObjectURL(state.currentUrl); state.currentUrl = null; }
      if (record.blob) { state.currentUrl = URL.createObjectURL(record.blob); audio.src = state.currentUrl; }
      else { showToast('الملف الأصلي ما بقاش متاح. عاود اختارو.'); return; }
      audio.load(); state.currentId = id;
      state.recent = [id, ...state.recent.filter(x => x !== id)].slice(0,60);
      $('currentTitle').textContent = track.name; $('currentArtist').textContent = track.artist || 'ملف صوتي من هاتفك'; $('currentArt').textContent = '♫';
      $('playerStatus').textContent = 'دابا كتسمع'; updateCurrentFavorite(); saveMeta(); render();
      try { await audio.play(); } catch (e) { $('playBtn').textContent = '▶'; showToast('ضغط على زر التشغيل باش تبدا الأغنية.'); }
    } catch (e) { console.error(e); showToast('وقع مشكل فقراءة الملف.'); }
  }
  function updatePlayButton() { $('playBtn').textContent = audio.paused ? '▶' : 'Ⅱ'; }
  async function togglePlay() {
    if (isNativeCurrent()) { window.AndroidMusic.togglePlay(); return; }
    if (!state.currentId) { const first = selectedList()[0] || state.tracks[0]; if (first) await playTrack(first.id); else showToast('زيد الأغاني أولاً.'); return; }
    if (audio.paused) { try { await audio.play(); } catch(e) { showToast('ما قدرناش نشغلو الأغنية.'); } }
    else audio.pause();
    updatePlayButton();
  }
  function nextTrack(fromEnded = false) {
    const list = state.tracks;
    if (!list.length) return;
    if (isNativeCurrent() && !fromEnded) { window.AndroidMusic.next(); return; }
    if (fromEnded && state.repeat === 'one') { audio.currentTime = 0; audio.play().catch(()=>{}); return; }
    let next;
    if (state.shuffle && list.length > 1) { const options = list.filter(t => t.id !== state.currentId); next = options[Math.floor(Math.random() * options.length)]; }
    else { const currentIndex = list.findIndex(t => t.id === state.currentId); if (currentIndex < list.length - 1) next = list[currentIndex + 1]; else if (state.repeat === 'all' || !fromEnded) next = list[0]; }
    if (next) playTrack(next.id); else { audio.pause(); audio.currentTime = 0; updatePlayButton(); }
  }
  function previousTrack() {
    if (isNativeCurrent()) { window.AndroidMusic.previous(); return; }
    if (audio.currentTime > 4) { audio.currentTime = 0; return; }
    const list = state.tracks, currentIndex = list.findIndex(t => t.id === state.currentId);
    const prev = list[currentIndex > 0 ? currentIndex - 1 : list.length - 1]; if (prev) playTrack(prev.id);
  }
  function toggleFavorite(id) {
    if (state.favorites.includes(id)) state.favorites = state.favorites.filter(x => x !== id);
    else state.favorites.push(id);
    saveMeta(); render(); updateCurrentFavorite();
  }
  function updateCurrentFavorite() {
    const liked = state.currentId && state.favorites.includes(state.currentId);
    $('favoriteCurrentBtn').textContent = liked ? '♥' : '♡';
    $('favoriteCurrentBtn').classList.toggle('liked', !!liked);
  }
  function createPlaylist() { $('playlistNameInput').value = ''; $('playlistModal').hidden = false; $('playlistNameInput').focus(); }
  function confirmCreatePlaylist() {
    const name = $('playlistNameInput').value.trim();
    if (!name) { showToast('كتب اسم القائمة أولاً.'); return; }
    const id = `pl-${Date.now()}-${Math.random().toString(36).slice(2,7)}`;
    state.playlists.push({ id, name, trackIds: [] }); saveMeta(); $('playlistModal').hidden = true; setView('playlists'); showToast('تخلقات قائمة التشغيل.');
  }
  function renderPlaylistView() {
    const container = $('songList'); container.innerHTML = '';
    if (!state.playlists.length) { container.innerHTML = '<div class="empty-state"><div class="empty-icon">♫</div><h3>ما عندك حتى قائمة</h3><p>صايب أول قائمة وجمع فيها الأغاني اللي كتعجبك.</p><button class="primary-btn" id="emptyAction">＋ قائمة جديدة</button></div>'; $('emptyAction').onclick = createPlaylist; return; }
    state.playlists.forEach(pl => {
      const count = pl.trackIds.filter(id => state.tracks.some(t => t.id === id)).length;
      const row = document.createElement('article'); row.className = 'song-row';
      row.innerHTML = `<div class="song-art c2">♫</div><div class="song-meta"><strong>${safeText(pl.name)}</strong><small>${count} أغنية</small></div><div class="row-actions"><button class="mini-action" title="فتح">›</button><button class="mini-action more" title="حذف القائمة">⋯</button></div>`;
      row.querySelector('[title="فتح"]').onclick = () => setView(`playlist:${pl.id}`);
      row.querySelector('[title="حذف القائمة"]').onclick = () => { if (confirm(`واش متأكد تمسح قائمة ${pl.name}؟`)) { state.playlists=state.playlists.filter(p=>p.id!==pl.id); saveMeta(); render(); } };
      container.appendChild(row);
    });
  }
  function openAddToPlaylist(trackId) {
    state.pendingPlaylistTrack = trackId;
    const choices = $('playlistChoices'); choices.innerHTML = '';
    if (!state.playlists.length) { choices.innerHTML = '<p class="modal-note">ما عندك حتى قائمة. صايب قائمة جديدة أولاً.</p>'; }
    state.playlists.forEach(pl => {
      const button = document.createElement('button'); button.className = 'playlist-choice'; button.textContent = pl.name;
      button.onclick = () => { if (!pl.trackIds.includes(trackId)) pl.trackIds.push(trackId); saveMeta(); $('addToPlaylistModal').hidden=true; showToast('تزادت الأغنية للقائمة.'); };
      choices.appendChild(button);
    });
    const create = document.createElement('button'); create.className = 'secondary-btn full'; create.textContent = '＋ إنشاء قائمة جديدة'; create.onclick = () => { $('addToPlaylistModal').hidden=true; createPlaylist(); };
    choices.appendChild(create); $('addToPlaylistModal').hidden = false;
  }
  async function removeTrack(track) {
    const id = typeof track === 'string' ? track : track.id;
    if (!confirm('واش متأكد تحيد هاد الأغنية من مكتبتك؟')) return;
    const wasCurrentTrack = state.currentId === id;
    const wasNativeCurrentTrack = wasCurrentTrack && isNativeCurrent();
    await dbDelete(id); state.tracks = state.tracks.filter(t => t.id !== id);
    state.favorites = state.favorites.filter(x => x !== id); state.recent = state.recent.filter(x => x !== id);
    state.playlists.forEach(p => p.trackIds = p.trackIds.filter(x => x !== id));
    if (wasCurrentTrack) {
      if (wasNativeCurrentTrack) window.AndroidMusic.stopPlayback();
      audio.pause(); audio.removeAttribute('src'); audio.load(); state.currentId=null;
      $('currentTitle').textContent='اختار أغنية'; $('currentArtist').textContent='LuckMusic Player';
      $('playerStatus').textContent='ما كاين حتى شي أغنية خدامة'; updatePlayButton();
    }
    saveMeta(); render(); showToast('تحيدات الأغنية من المكتبة.');
  }
  function toggleRepeat() {
    state.repeat = state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off';
    $('repeatBtn').classList.toggle('active', state.repeat !== 'off'); $('repeatBtn').textContent = state.repeat === 'one' ? '↻¹' : '↻';
    $('repeatBtn').title = state.repeat === 'off' ? 'التكرار متوقف' : state.repeat === 'all' ? 'تكرار القائمة' : 'تكرار الأغنية';
    if(window.AndroidMusic) window.AndroidMusic.setRepeatMode(state.repeat);
    saveMeta();
  }
  function startSleepTimer(minutes) {
    clearTimeout(state.sleepTimerId); state.sleepTimerId = null; state.sleepDeadline = null;
    if (!minutes) { showToast('مؤقت النوم متوقف.'); return; }
    state.sleepDeadline = Date.now() + minutes * 60000;
    state.sleepTimerId = setTimeout(() => {
      if (isNativeCurrent()) window.AndroidMusic.pausePlayback();
      else audio.pause();
      updatePlayButton();
      state.sleepDeadline=null;
      showToast('توقف التشغيل حسب مؤقت النوم.');
    }, minutes * 60000);
    showToast(`مؤقت النوم تضبط على ${minutes} دقيقة.`);
  }
  function applyAccent() {
    document.body.classList.remove('accent-purple','accent-blue','accent-green');
    if (state.accent !== 'orange') document.body.classList.add(`accent-${state.accent}`);
    document.querySelectorAll('.color-dot').forEach(b => b.classList.toggle('active', b.dataset.accent === state.accent));
  }
  function openSettings() {
    $('autoNextSetting').checked = state.autoNext; $('showAllSetting').checked = state.showAll;
    $('settingsModal').hidden = false; applyAccent();
  }
  function exportBackup() {
    const backup = { version:1, exportedAt:new Date().toISOString(), favorites:state.favorites, playlists:state.playlists, recent:state.recent, settings:{ shuffle:state.shuffle, repeat:state.repeat, sort:state.sort, accent:state.accent, autoNext:state.autoNext, showAll:state.showAll } };
    const blob = new Blob([JSON.stringify(backup,null,2)], {type:'application/json'});
    const url = URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download='LuckMusic-Backup.json'; a.click(); URL.revokeObjectURL(url); showToast('تصدّرات نسخة من القوائم والمفضلة.');
  }
  async function clearLibrary() {
    if (!confirm('غادي يتم مسح الأغاني المحفوظة والمفضلة وقوائم التشغيل. واش متأكد؟')) return;
    await dbClear();
    if (window.AndroidMusic) window.AndroidMusic.stopPlayback();
    state.tracks=[]; state.favorites=[]; state.playlists=[]; state.recent=[]; state.currentId=null;
    audio.pause(); audio.removeAttribute('src'); audio.load(); if(state.currentUrl) URL.revokeObjectURL(state.currentUrl); state.currentUrl=null;
    $('currentTitle').textContent='اختار أغنية'; $('currentArtist').textContent='LuckMusic Player'; $('playerStatus').textContent='ما كاين حتى شي أغنية خدامة';
    saveMeta(); updatePlayButton(); updateCurrentFavorite(); $('settingsModal').hidden=true; setView('all'); showToast('تم مسح المكتبة.');
  }
  function wireEvents() {
    $('addSongsBtn').onclick = () => $('audioInput').click();
    $('emptyAddBtn').onclick = () => window.AndroidMusic ? scanNativeMusic() : $('audioInput').click();
    $('scanPhoneBtn').onclick = scanNativeMusic;
    $('addFolderBtn').onclick = () => $('folderInput').click();
    $('audioInput').addEventListener('change', async e => { await handleFiles(e.target.files); e.target.value=''; });
    $('folderInput').addEventListener('change', async e => { await handleFiles(e.target.files); e.target.value=''; });
    document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => b.dataset.view === 'playlists' ? (setView('playlists'),renderPlaylistView()) : setView(b.dataset.view)));
    document.querySelectorAll('.bottom-item[data-view]').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
    $('searchInput').addEventListener('input', () => state.view === 'playlists' ? renderPlaylistView() : render());
    $('sortBtn').onclick = () => { state.sort = state.sort === 'name' ? 'added' : 'name'; saveMeta(); render(); showToast(state.sort === 'name' ? 'الترتيب حسب الاسم.' : 'الأحدث أولاً.'); };
    $('newPlaylistBtn').onclick = createPlaylist; $('createPlaylistConfirm').onclick = confirmCreatePlaylist;
    $('playlistNameInput').addEventListener('keydown', e => { if(e.key==='Enter') confirmCreatePlaylist(); });
    $('playBtn').onclick = togglePlay; $('prevBtn').onclick = previousTrack; $('nextBtn').onclick = () => nextTrack(false);
    $('continuePlay').onclick = () => { const t=currentTrack() || state.tracks.find(x=>state.recent.includes(x.id)); if(t && state.currentId !== t.id) playTrack(t.id); else togglePlay(); };
    $('continueOpen').onclick = openNowPlaying; $('continueOpen').onkeydown = e => { if(e.key==='Enter'||e.key===' ') openNowPlaying(); };
    document.querySelector('.current-meta').onclick = openNowPlaying;
    $('currentArt').onclick = openNowPlaying;
    $('largePlayBtn').onclick = togglePlay; $('largePrevBtn').onclick = previousTrack; $('largeNextBtn').onclick = () => nextTrack(false);
    $('largeFavoriteBtn').onclick = () => state.currentId && toggleFavorite(state.currentId);
    $('largeSeekBar').addEventListener('input', () => { if(isNativeCurrent()) { const t=currentTrack(); window.AndroidMusic.seekToMs(Math.round((Number($('largeSeekBar').value)/1000)*(t.durationMs||0))); } else if(audio.duration) audio.currentTime=(Number($('largeSeekBar').value)/1000)*audio.duration; });
    $('shuffleBtn').onclick = () => { state.shuffle=!state.shuffle; $('shuffleBtn').classList.toggle('active',state.shuffle); if(window.AndroidMusic) window.AndroidMusic.setShuffle(state.shuffle); saveMeta(); showToast(state.shuffle?'الخلط مفعل.':'الخلط متوقف.'); };
    $('repeatBtn').onclick = toggleRepeat;
    $('favoriteCurrentBtn').onclick = () => state.currentId && toggleFavorite(state.currentId);
    audio.addEventListener('play', updatePlayButton); audio.addEventListener('pause', updatePlayButton);
    audio.addEventListener('timeupdate', () => { const value = audio.duration ? audio.currentTime/audio.duration*1000 : 0; $('seekBar').value=value; $('timeLabel').textContent=`${formatTime(audio.currentTime)} / ${formatTime(audio.duration)}`; });
    $('seekBar').addEventListener('input', () => { if (isNativeCurrent()) { const t=currentTrack(); window.AndroidMusic.seekToMs(Math.round((Number($('seekBar').value)/1000)*(t.durationMs||0))); } else if(audio.duration) audio.currentTime=(Number($('seekBar').value)/1000)*audio.duration; });
    $('volumeBar').addEventListener('input', () => { audio.volume=Number($('volumeBar').value); if(window.AndroidMusic) window.AndroidMusic.setVolume(Number($('volumeBar').value)); }); audio.volume=.85;
    audio.addEventListener('ended', () => { if(state.autoNext) nextTrack(true); else updatePlayButton(); });
    $('settingsBtn').onclick=openSettings; $('bottomSettings').onclick=openSettings;
    document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => $(b.dataset.close).hidden=true));
    document.querySelectorAll('.modal-backdrop').forEach(backdrop => backdrop.addEventListener('click', e => { if(e.target===backdrop) backdrop.hidden=true; }));
    document.querySelectorAll('.color-dot').forEach(b => b.onclick=()=>{ state.accent=b.dataset.accent; applyAccent(); saveMeta(); });
    $('autoNextSetting').onchange=e=>{state.autoNext=e.target.checked;if(window.AndroidMusic)window.AndroidMusic.setAutoNext(state.autoNext);saveMeta();};
    $('showAllSetting').onchange=e=>{state.showAll=e.target.checked;saveMeta();};
    $('sleepTimer').onchange=e=>startSleepTimer(Number(e.target.value));
    $('exportBackupBtn').onclick=exportBackup; $('clearLibraryBtn').onclick=clearLibrary;
    $('menuBtn').onclick=()=>showToast('استعمل الأقسام اللي تحت باش تتنقل فالمكتبة.');
  }
  async function scanNativeMusic() {
    if (!window.AndroidMusic) {
      showToast('اكتشاف جميع أغاني الهاتف يحتاج نسخة Android الأصلية.');
      $('storageHint').textContent = 'المسح التلقائي متوفر في نسخة Android الأصلية، وليس WebIntoApp HTML فقط.';
      return;
    }
    try {
      if (!window.AndroidMusic.hasAudioPermission()) {
        window.AndroidMusic.requestAudioPermission();
        $('storageHint').textContent = 'وافق على إذن الموسيقى والصوتيات باش نعرضو جميع الأغاني.';
        return;
      }
      $('scanPhoneBtn').disabled = true;
      $('scanPhoneBtn').innerHTML = '<span>…</span> كنقلبو على الأغاني';
      const raw = window.AndroidMusic.getAllSongs();
      const found = JSON.parse(raw || '[]');
      if (!Array.isArray(found)) throw new Error(found.error || 'تعذر قراءة مكتبة الهاتف');
      const nativeTracks = found.map(item => ({
        id: `android-${item.id}`, nativeId: String(item.id),
        name: item.name || item.fileName || 'أغنية بدون عنوان',
        fileName: item.fileName || item.name || '',
        artist: item.artist && item.artist !== '<unknown>' ? item.artist : 'فنان غير معروف',
        album: item.album && item.album !== '<unknown>' ? item.album : '',
        durationMs: Number(item.durationMs || 0), nativeUri: item.uri,
        artUri: item.artUri || '', source: 'android',
        type: item.mimeType || 'audio/*', size: Number(item.size || 0), addedAt: Date.now()
      })).filter(t => t.nativeUri);
      const otherTracks = state.tracks.filter(t => t.source !== 'android');
      const ids = new Set(nativeTracks.map(t => t.id));
      for (const old of state.tracks.filter(t => t.source === 'android' && !ids.has(t.id))) await dbDelete(old.id);
      for (const track of nativeTracks) await dbPut(track);
      state.tracks = [...otherTracks, ...nativeTracks];
      if (state.sort === 'added') state.tracks.sort((a,b) => b.addedAt-a.addedAt);
      render();
      $('storageHint').textContent = nativeTracks.length
        ? `لقينا ${nativeTracks.length} أغنية في الهاتف. غادي نعاودو نحدّثو المكتبة ملي تفتح التطبيق.`
        : 'ما لقيناش أغاني موسيقية في مكتبة الهاتف.';
      showToast(nativeTracks.length ? `تلقينا ${nativeTracks.length} أغنية.` : 'ما لقيناش أغاني فالهاتف.');
      setTimeout(() => { try { window.onNativePlaybackState(window.AndroidMusic.getCurrentState()); } catch(e) {} }, 300);
    } catch (error) {
      console.error(error);
      showToast('وقع مشكل أثناء فحص الأغاني: ' + (error.message || 'خطأ غير معروف'));
    } finally {
      $('scanPhoneBtn').disabled = false;
      $('scanPhoneBtn').innerHTML = '<span>⟳</span> اكتشف جميع أغاني الهاتف';
    }
  }
  window.onNativeAudioPermissionResult = granted => {
    if (granted) scanNativeMusic();
    else showToast('خاصك تسمح بالوصول للموسيقى باش يبانوا الأغاني.');
  };

  window.onNativePlaybackState = raw => {
    try {
      const info = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!info) return;
      window.__luckNativePlaying = !!info.isPlaying;
      if (info.mediaId) {
        const id = info.mediaId;
        if (state.tracks.some(t => t.id === id)) {
          if (state.currentId !== id) state.recent = [id, ...state.recent.filter(x => x !== id)].slice(0,60);
          state.currentId = id;
          const track = currentTrack();
          $('currentTitle').textContent = track.name; $('currentArtist').textContent = track.artist || 'فنان غير معروف';
          $('playerStatus').textContent = info.isPlaying ? 'دابا كتسمع' : 'متوقفة مؤقتاً';
          saveMeta(); render(); updateCurrentFavorite();
        } else if (info.title) {
          $('currentTitle').textContent = info.title; $('currentArtist').textContent = info.artist || 'LuckMusic';
        }
      }
      $('playBtn').textContent = info.isPlaying ? 'Ⅱ' : '▶'; $('largePlayBtn').textContent = info.isPlaying ? 'Ⅱ' : '▶';
      $('continuePlay').textContent = info.isPlaying ? 'Ⅱ' : '▶';
      updateNowPlayingCard();
    } catch(e) { console.warn('Native state update failed', e); }
  };
  window.onNativePlaybackProgress = (position, duration, playing) => {
    window.__luckNativePlaying = !!playing;
    const p = Number(position)||0, d = Number(duration)||0;
    const v = d > 0 ? Math.min(1000,Math.max(0,p/d*1000)) : 0;
    $('seekBar').value = v; $('largeSeekBar').value = v;
    $('timeLabel').textContent = `${formatTime(p/1000)} / ${formatTime(d/1000)}`;
    $('largeCurrentTime').textContent = formatTime(p/1000); $('largeDuration').textContent = formatTime(d/1000);
    $('playBtn').textContent = playing ? 'Ⅱ' : '▶'; $('largePlayBtn').textContent = playing ? 'Ⅱ' : '▶'; $('continuePlay').textContent = playing ? 'Ⅱ' : '▶';
  };

  window.showNativeError = message => showToast(message || 'وقع خطأ في مشغل أندرويد.');
  async function init() {
    loadMeta();
    try {
      db = await openDB();
      const records = await dbGetAll();
      state.tracks = records.map(r => ({
        id:r.id, name:r.name, fileName:r.fileName || r.name, artist:r.artist || '', album:r.album || '',
        durationMs:r.durationMs || 0, nativeUri:r.nativeUri || null, artUri:r.artUri || '',
        source:r.source || 'file', size:r.size || 0, type:r.type || 'audio/mpeg',
        lastModified:r.lastModified || 0, addedAt:r.addedAt || Date.now()
      }));
    } catch (e) {
      console.error(e); $('storageHint').textContent = 'التخزين الدائم غير متاح فهاد المتصفح. جرب متصفح آخر أو تأكد من إعدادات التطبيق.';
      showToast('تعذر فتح التخزين الدائم.');
    }
    applyAccent(); wireEvents();
    $('shuffleBtn').classList.toggle('active',state.shuffle);
    $('repeatBtn').classList.toggle('active',state.repeat!=='off'); $('repeatBtn').textContent=state.repeat==='one'?'↻¹':'↻';
    if (state.currentId && !state.tracks.some(t=>t.id===state.currentId)) state.currentId=null;
    setView('all'); updateCurrentFavorite(); updatePlayButton();
    if (state.tracks.length) $('storageHint').textContent=`عندك ${state.tracks.length} أغنية محفوظة فهاد الجهاز. زيد ملفات أخرى بلا ما تضيع المكتبة.`;
    if (window.AndroidMusic) {
      try { window.onNativePlaybackState(window.AndroidMusic.getCurrentState()); } catch(e) {}
      window.AndroidMusic.setShuffle(state.shuffle);
      window.AndroidMusic.setRepeatMode(state.repeat);
      window.AndroidMusic.setAutoNext(state.autoNext);
      setTimeout(scanNativeMusic, 400);
    }
    updateNowPlayingCard();
  }
  document.addEventListener('visibilitychange', () => { if(document.visibilityState==='hidden') saveMeta(); });
  window.addEventListener('beforeunload', saveMeta);
  init();
})();
