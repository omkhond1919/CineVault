/* ============================================================
   CineVault — script.js
   Full TMDB API integration: search, browse, genres, details,
   trailers, star ratings (localStorage), pagination
   ============================================================ */

/* ──────────────────────────────────────────────────────────
   1.  CONFIGURATION
   ────────────────────────────────────────────────────────── */
const TMDB_BASE   = 'https://api.themoviedb.org/3';
const IMG_BASE    = 'https://image.tmdb.org/t/p';
const IMG_W500    = `${IMG_BASE}/w500`;
const IMG_W1280   = `${IMG_BASE}/w1280`;
const IMG_ORIG    = `${IMG_BASE}/original`;
const PLACEHOLDER = 'https://via.placeholder.com/300x450/181828/7a7a9a?text=No+Poster';

/* ──────────────────────────────────────────────────────────
   2.  STATE
   ────────────────────────────────────────────────────────── */
const state = {
  apiKey        : localStorage.getItem('tmdb_api_key') || '',
  activeTab     : 'trending',
  activeGenre   : 0,          // 0 = All
  searchQuery   : '',
  currentPage   : 1,
  totalPages    : 1,
  genres        : [],         // [{id, name}]
  activeMovieId : null,
  searchDebounce: null,
  loading       : false,
};

/* ──────────────────────────────────────────────────────────
   3.  TMDB API HELPERS
   ────────────────────────────────────────────────────────── */

/** Generic fetch wrapper – throws on HTTP error */
async function tmdb(endpoint, params = {}) {
  if (!state.apiKey) throw new Error('NO_KEY');
  const url = new URL(`${TMDB_BASE}${endpoint}`);
  url.searchParams.set('api_key', state.apiKey);
  url.searchParams.set('language', 'en-US');
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url.toString());
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.status_message || `HTTP ${res.status}`);
  }
  return res.json();
}

/** Validate key: returns true/false */
async function validateKey(key) {
  try {
    const url = `${TMDB_BASE}/configuration?api_key=${key}`;
    const res = await fetch(url);
    return res.ok;
  } catch { return false; }
}

/** Fetch genre list once */
async function fetchGenres() {
  try {
    const data = await tmdb('/genre/movie/list');
    state.genres = data.genres;
    buildGenreChips();
  } catch { /* ignore if no key yet */ }
}

/** Category endpoints mapping */
function categoryEndpoint(tab) {
  const map = {
    trending  : '/trending/movie/day',
    popular   : '/movie/popular',
    toprated  : '/movie/top_rated',
    upcoming  : '/movie/upcoming',
    nowplaying: '/movie/now_playing',
  };
  return map[tab] || '/movie/popular';
}

/** Fetch a page of category movies */
async function fetchCategory(tab, page = 1) {
  const extra = {};
  if (state.activeGenre) extra.with_genres = state.activeGenre;
  // trending doesn't support page param in the same way, but it still works
  return tmdb(categoryEndpoint(tab), { page, ...extra });
}

/** Search movies */
async function fetchSearch(query, page = 1) {
  return tmdb('/search/movie', { query, page, include_adult: false });
}

/** Full movie details + videos + credits in one call */
async function fetchMovieDetails(id) {
  return tmdb(`/movie/${id}`, { append_to_response: 'videos,credits' });
}

/* ──────────────────────────────────────────────────────────
   4.  RENDER HELPERS
   ────────────────────────────────────────────────────────── */

function posterUrl(path) {
  return path ? `${IMG_W500}${path}` : PLACEHOLDER;
}
function backdropUrl(path) {
  return path ? `${IMG_W1280}${path}` : '';
}
function genreName(ids) {
  if (!ids || !ids.length) return '';
  const g = state.genres.find(g => g.id === ids[0]);
  return g ? g.name : '';
}
function formatMoney(n) {
  if (!n) return '—';
  return '$' + (n / 1_000_000).toFixed(1) + 'M';
}
function formatRuntime(min) {
  if (!min) return '—';
  return `${Math.floor(min / 60)}h ${min % 60}m`;
}

/* ──────────────────────────────────────────────────────────
   5.  GRID RENDERING
   ────────────────────────────────────────────────────────── */

function showSkeletons(count = 8) {
  const grid = document.getElementById('movieGrid');
  grid.innerHTML = Array(count).fill('<div class="skeleton-card"></div>').join('');
  document.getElementById('noResults').classList.remove('visible');
}

function renderGrid(movies) {
  const grid = document.getElementById('movieGrid');
  const noResults = document.getElementById('noResults');
  grid.innerHTML = '';

  if (!movies || !movies.length) {
    noResults.classList.add('visible');
    return;
  }
  noResults.classList.remove('visible');

  movies.forEach((movie, i) => {
    const card = buildCard(movie, i);
    grid.appendChild(card);
  });
}

function buildCard(movie, index) {
  const userRating = getSavedRating(movie.id);
  const tmdbScore  = movie.vote_average ? movie.vote_average.toFixed(1) : '';
  const genre      = genreName(movie.genre_ids || (movie.genres ? movie.genres.map(g => g.id) : []));
  const year       = movie.release_date ? movie.release_date.slice(0, 4) : '';

  const card = document.createElement('div');
  card.className = 'movie-card';
  card.style.setProperty('--i', index);
  card.dataset.id = movie.id;

  card.innerHTML = `
    <div class="card-poster-wrap">
      <img
        class="card-poster"
        src="${posterUrl(movie.poster_path)}"
        alt="${movie.title}"
        loading="lazy"
        onerror="this.src='${PLACEHOLDER}'"
      />
      <div class="card-overlay"></div>
      ${year ? `<span class="card-year">${year}</span>` : ''}
      ${genre ? `<span class="card-genre">${genre}</span>` : ''}
      ${tmdbScore ? `<span class="card-tmdb-score">★ ${tmdbScore}</span>` : ''}
    </div>
    <div class="card-body">
      <h3 class="card-title">${movie.title}</h3>
      <div class="card-rating">
        <div class="stars-row" data-movie-id="${movie.id}">
          ${buildStarsHTML(userRating, movie.id)}
        </div>
        <span class="rating-display" id="avg-${movie.id}">
          ${userRating ? `${userRating}★` : 'Rate it'}
        </span>
      </div>
    </div>
  `;

  // Open modal on poster or title click
  card.querySelector('.card-poster-wrap').addEventListener('click', () => openModal(movie.id));
  card.querySelector('.card-title').addEventListener('click', () => openModal(movie.id));

  // Stars
  attachStarEvents(card.querySelectorAll('.star'), movie.id, 'card');

  return card;
}

/* ──────────────────────────────────────────────────────────
   6.  STARS
   ────────────────────────────────────────────────────────── */

function buildStarsHTML(currentRating, movieId) {
  return Array.from({length: 5}, (_, i) => {
    const v   = i + 1;
    const lit = v <= currentRating ? 'lit' : '';
    return `<span class="star ${lit}" data-value="${v}" data-movie-id="${movieId}" aria-label="${v} star">★</span>`;
  }).join('');
}

function attachStarEvents(stars, movieId, context) {
  const container = stars[0]?.closest('.stars-row, .modal-stars');
  if (!container) return;

  stars.forEach(star => {
    star.addEventListener('mouseenter', () => {
      const val = +star.dataset.value;
      stars.forEach(s => {
        s.classList.toggle('hovered', +s.dataset.value <= val);
        s.classList.remove('lit');
      });
    });
    star.addEventListener('click', e => {
      e.stopPropagation();
      rateMovie(movieId, +star.dataset.value, stars);
    });
  });

  container.addEventListener('mouseleave', () => {
    const saved = getSavedRating(movieId);
    stars.forEach(s => {
      s.classList.remove('hovered');
      s.classList.toggle('lit', +s.dataset.value <= saved);
    });
  });
}

/* ──────────────────────────────────────────────────────────
   7.  RATING  (localStorage)
   ────────────────────────────────────────────────────────── */

function getSavedRating(movieId) {
  return parseInt(localStorage.getItem(`cvr_${movieId}`)) || 0;
}

function rateMovie(movieId, rating, starsNodeList) {
  localStorage.setItem(`cvr_${movieId}`, rating);

  // Update the stars that were clicked
  starsNodeList.forEach(s => {
    s.classList.remove('hovered');
    s.classList.toggle('lit', +s.dataset.value <= rating);
  });

  // Update card avg label
  const avgEl = document.getElementById(`avg-${movieId}`);
  if (avgEl) avgEl.textContent = `${rating}★`;

  // Sync modal stars if open
  if (state.activeMovieId === movieId) {
    document.querySelectorAll('#modalStars .star').forEach(s => {
      s.classList.toggle('lit', +s.dataset.value <= rating);
    });
    document.getElementById('modalAvg').textContent = `Your rating: ${rating} / 5`;
  }

  showToast(`Rated "${document.getElementById(`avg-${movieId}`)?.closest('.movie-card')?.querySelector('.card-title')?.textContent || 'movie'}" ${rating}★`);
}

/* ──────────────────────────────────────────────────────────
   8.  MODAL
   ────────────────────────────────────────────────────────── */

async function openModal(movieId) {
  state.activeMovieId = movieId;
  document.getElementById('modalOverlay').classList.add('open');
  document.body.style.overflow = 'hidden';

  // Show loading state
  document.getElementById('modalTitle').textContent = 'Loading…';
  document.getElementById('modalDesc').textContent  = '';
  document.getElementById('modalBackdrop').src      = '';
  document.getElementById('modalPosterFloat').src   = '';
  document.getElementById('modalCast').innerHTML    = '';
  document.getElementById('trailerBtn').disabled    = true;
  document.getElementById('trailerBtn').style.display = 'inline-block';

  try {
    const movie = await fetchMovieDetails(movieId);
    populateModal(movie);
  } catch (err) {
    document.getElementById('modalTitle').textContent = 'Failed to load';
    document.getElementById('modalDesc').textContent  = err.message;
  }
}

function populateModal(movie) {
  // Images
  if (movie.backdrop_path) {
    document.getElementById('modalBackdrop').src = backdropUrl(movie.backdrop_path);
  }
  document.getElementById('modalPosterFloat').src = posterUrl(movie.poster_path);
  document.getElementById('modalPosterFloat').alt = movie.title;

  // Text
  document.getElementById('modalGenre').textContent =
    movie.genres?.map(g => g.name).join(' · ') || '';
  document.getElementById('modalTitle').textContent   = movie.title;
  document.getElementById('modalYear').textContent    = movie.release_date?.slice(0,4) || '';
  document.getElementById('modalRuntime').textContent = formatRuntime(movie.runtime);
  document.getElementById('modalTmdbRating').textContent =
    movie.vote_average ? `★ ${movie.vote_average.toFixed(1)} TMDB` : '';
  document.getElementById('modalTagline').textContent  = movie.tagline || '';
  document.getElementById('modalDesc').textContent     = movie.overview || 'No description available.';
  document.getElementById('tmdbLink').href             = `https://www.themoviedb.org/movie/${movie.id}`;

  // Details grid
  const director = movie.credits?.crew?.find(p => p.job === 'Director');
  document.getElementById('modalDirector').textContent = director?.name || '—';
  document.getElementById('modalLanguage').textContent =
    movie.spoken_languages?.[0]?.english_name || movie.original_language?.toUpperCase() || '—';
  document.getElementById('modalBudget').textContent  = formatMoney(movie.budget);
  document.getElementById('modalRevenue').textContent = formatMoney(movie.revenue);

  // Cast
  const cast = (movie.credits?.cast || []).slice(0, 8);
  document.getElementById('modalCast').innerHTML =
    cast.length
      ? cast.map(a => `<span class="cast-chip">${a.name}</span>`).join('')
      : '<span class="cast-chip">—</span>';

  // User stars
  const saved = getSavedRating(movie.id);
  const modalStars = document.getElementById('modalStars');
  modalStars.innerHTML = buildStarsHTML(saved, movie.id);
  attachStarEvents(modalStars.querySelectorAll('.star'), movie.id, 'modal');
  document.getElementById('modalAvg').textContent =
    saved ? `Your rating: ${saved} / 5` : 'Click to rate';

  // Trailer
  const trailer = (movie.videos?.results || []).find(
    v => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser')
  );
  const btn = document.getElementById('trailerBtn');
  if (trailer) {
    btn.disabled = false;
    btn.onclick  = () => openTrailer(`https://www.youtube.com/embed/${trailer.key}?autoplay=1`);
  } else {
    btn.disabled = true;
    btn.textContent = 'No Trailer';
  }
}

function closeModal() {
  document.getElementById('modalOverlay').classList.remove('open');
  state.activeMovieId = null;
  document.body.style.overflow = '';
}

/* ──────────────────────────────────────────────────────────
   9.  TRAILER
   ────────────────────────────────────────────────────────── */

function openTrailer(embedUrl) {
  document.getElementById('trailerEmbed').innerHTML =
    `<iframe src="${embedUrl}" allowfullscreen allow="autoplay; encrypted-media"></iframe>`;
  document.getElementById('trailerOverlay').classList.add('open');
}

function closeTrailer() {
  document.getElementById('trailerOverlay').classList.remove('open');
  document.getElementById('trailerEmbed').innerHTML = '';
}

/* ──────────────────────────────────────────────────────────
   10. LOAD PAGE  (main data loader)
   ────────────────────────────────────────────────────────── */

async function loadPage(page = 1) {
  if (state.loading) return;
  if (!state.apiKey) { showNeedKey(); return; }

  state.loading = true;
  state.currentPage = page;
  showSkeletons();
  document.getElementById('pagination').innerHTML = '';

  try {
    let data;
    if (state.searchQuery) {
      data = await fetchSearch(state.searchQuery, page);
      setTitle(`Results for "${state.searchQuery}"`);
    } else {
      data = await fetchCategory(state.activeTab, page);
      setTitle(tabLabel(state.activeTab));
    }

    state.totalPages = Math.min(data.total_pages, 500); // TMDB caps at 500
    document.getElementById('resultCount').textContent =
      `${data.total_results?.toLocaleString() || 0} movies`;

    renderGrid(data.results);
    renderPagination(state.totalPages, page);
  } catch (err) {
    document.getElementById('movieGrid').innerHTML = '';
    if (err.message === 'NO_KEY') {
      showNeedKey();
    } else {
      showError(err.message);
    }
  } finally {
    state.loading = false;
  }
}

function showNeedKey() {
  document.getElementById('movieGrid').innerHTML = `
    <div style="grid-column:1/-1;padding:80px 0;text-align:center;color:var(--muted)">
      <div style="font-size:48px;margin-bottom:16px">🔑</div>
      <p style="font-size:16px;margin-bottom:8px">Add your free TMDB API key to browse movies.</p>
      <p style="font-size:13px">Click <strong style="color:var(--accent)">⚙ TMDB Key</strong> in the header to get started.</p>
    </div>`;
  document.getElementById('apiBanner').classList.add('visible');
}

function showError(msg) {
  document.getElementById('movieGrid').innerHTML = `
    <div style="grid-column:1/-1;padding:80px 0;text-align:center;color:var(--muted)">
      <div style="font-size:40px;margin-bottom:16px">⚠️</div>
      <p style="color:var(--accent2)">${msg}</p>
    </div>`;
}

function setTitle(title) {
  document.getElementById('sectionTitle').textContent = title;
}

function tabLabel(tab) {
  const labels = {
    trending  : 'Trending Today',
    popular   : 'Popular Movies',
    toprated  : 'Top Rated',
    upcoming  : 'Upcoming',
    nowplaying: 'Now Playing',
  };
  return labels[tab] || 'Movies';
}

/* ──────────────────────────────────────────────────────────
   11. PAGINATION
   ────────────────────────────────────────────────────────── */

function renderPagination(totalPages, current) {
  const container = document.getElementById('pagination');
  container.innerHTML = '';
  if (totalPages <= 1) return;

  // Show a window of pages around current
  const range  = [];
  const delta  = 2;
  const left   = Math.max(1, current - delta);
  const right  = Math.min(totalPages, current + delta);

  if (left > 1) {
    range.push(1);
    if (left > 2) range.push('…');
  }
  for (let i = left; i <= right; i++) range.push(i);
  if (right < totalPages) {
    if (right < totalPages - 1) range.push('…');
    range.push(totalPages);
  }

  // Prev
  const prev = makePageBtn('‹ Prev', current === 1);
  prev.addEventListener('click', () => { loadPage(current - 1); scrollToTop(); });
  container.appendChild(prev);

  range.forEach(p => {
    if (p === '…') {
      const el = document.createElement('span');
      el.textContent = '…'; el.style.cssText = 'padding:0 4px;color:var(--muted);line-height:40px';
      container.appendChild(el);
      return;
    }
    const btn = makePageBtn(p, false, p === current);
    btn.addEventListener('click', () => { loadPage(p); scrollToTop(); });
    container.appendChild(btn);
  });

  // Next
  const next = makePageBtn('Next ›', current === totalPages);
  next.addEventListener('click', () => { loadPage(current + 1); scrollToTop(); });
  container.appendChild(next);
}

function makePageBtn(label, disabled = false, active = false) {
  const btn = document.createElement('button');
  btn.className = 'page-btn' + (active ? ' active' : '');
  btn.textContent = label;
  btn.disabled = disabled;
  return btn;
}

function scrollToTop() {
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ──────────────────────────────────────────────────────────
   12. GENRE CHIPS
   ────────────────────────────────────────────────────────── */

function buildGenreChips() {
  const container = document.getElementById('genreFilters');
  // Keep "All Genres" chip
  const allChip = container.querySelector('[data-genre="0"]');
  container.innerHTML = '';
  container.appendChild(allChip);

  state.genres.forEach(g => {
    const btn = document.createElement('button');
    btn.className = 'genre-chip';
    btn.dataset.genre = g.id;
    btn.textContent = g.name;
    btn.addEventListener('click', () => selectGenre(g.id, btn));
    container.appendChild(btn);
  });
}

function selectGenre(id, btn) {
  state.activeGenre = id;
  state.currentPage = 1;
  document.querySelectorAll('.genre-chip').forEach(c => c.classList.remove('active'));
  btn.classList.add('active');
  loadPage(1);
}

/* ──────────────────────────────────────────────────────────
   13. SEARCH  (debounced)
   ────────────────────────────────────────────────────────── */

function handleSearch(e) {
  const q = e.target.value.trim();
  document.getElementById('clearSearch').classList.toggle('visible', q.length > 0);

  clearTimeout(state.searchDebounce);

  if (q.length === 0) {
    state.searchQuery = '';
    document.getElementById('searchSpinner').classList.remove('spin');
    loadPage(1);
    return;
  }

  // Show spinner while debouncing
  document.getElementById('searchSpinner').classList.add('spin');

  state.searchDebounce = setTimeout(async () => {
    state.searchQuery = q;
    state.currentPage = 1;
    document.getElementById('searchSpinner').classList.remove('spin');
    await loadPage(1);
  }, 450);
}

/* ──────────────────────────────────────────────────────────
   14. API KEY MANAGEMENT
   ────────────────────────────────────────────────────────── */

async function saveApiKey(key) {
  const trimmed = key.trim();
  if (!trimmed) { showToast('Please enter a key.'); return; }

  showToast('Validating key…');
  const valid = await validateKey(trimmed);
  if (!valid) {
    showToast('❌ Invalid API key. Check and try again.');
    return;
  }

  state.apiKey = trimmed;
  localStorage.setItem('tmdb_api_key', trimmed);
  document.getElementById('apiBanner').classList.remove('visible');
  document.getElementById('apiBadge').classList.add('connected');
  document.getElementById('apiBadge').textContent = '✓ TMDB Connected';
  showToast('✅ API key saved! Loading movies…');

  await fetchGenres();
  loadPage(1);
}

function updateKeyBadge() {
  const badge = document.getElementById('apiBadge');
  if (state.apiKey) {
    badge.classList.add('connected');
    badge.textContent = '✓ TMDB Connected';
  }
}

/* ──────────────────────────────────────────────────────────
   15. TOAST
   ────────────────────────────────────────────────────────── */

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._t);
  t._t = setTimeout(() => t.classList.remove('show'), 2800);
}

/* ──────────────────────────────────────────────────────────
   16. EVENT LISTENERS
   ────────────────────────────────────────────────────────── */

function bindEvents() {
  // Search
  document.getElementById('searchInput').addEventListener('input', handleSearch);

  // Clear search
  document.getElementById('clearSearch').addEventListener('click', () => {
    const input = document.getElementById('searchInput');
    input.value = '';
    state.searchQuery = '';
    state.currentPage = 1;
    document.getElementById('clearSearch').classList.remove('visible');
    document.getElementById('searchSpinner').classList.remove('spin');
    clearTimeout(state.searchDebounce);
    loadPage(1);
  });

  // Tabs
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.activeTab    = btn.dataset.tab;
      state.searchQuery  = '';
      state.currentPage  = 1;
      document.getElementById('searchInput').value = '';
      document.getElementById('clearSearch').classList.remove('visible');
      loadPage(1);
    });
  });

  // Genre "All" chip
  document.querySelector('.genre-chip[data-genre="0"]').addEventListener('click', (e) => {
    state.activeGenre = 0;
    document.querySelectorAll('.genre-chip').forEach(c => c.classList.remove('active'));
    e.currentTarget.classList.add('active');
    loadPage(1);
  });

  // Modal close
  document.getElementById('modalClose').addEventListener('click', closeModal);
  document.getElementById('modalOverlay').addEventListener('click', e => {
    if (e.target === e.currentTarget) closeModal();
  });

  // Trailer modal close
  document.getElementById('trailerClose').addEventListener('click', closeTrailer);
  document.getElementById('trailerOverlay').addEventListener('click', e => {
    if (e.target === e.currentTarget) closeTrailer();
  });

  // Keyboard ESC
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (document.getElementById('trailerOverlay').classList.contains('open')) closeTrailer();
      else if (document.getElementById('modalOverlay').classList.contains('open')) closeModal();
    }
  });

  // API key panel
  document.getElementById('apiBadge').addEventListener('click', () => {
    document.getElementById('apiBanner').classList.toggle('visible');
    document.getElementById('apiKeyInput').value = state.apiKey;
  });
  document.getElementById('apiKeySave').addEventListener('click', () => {
    saveApiKey(document.getElementById('apiKeyInput').value);
  });
  document.getElementById('apiKeyInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') saveApiKey(e.target.value);
  });
  document.getElementById('apiBannerClose').addEventListener('click', () => {
    document.getElementById('apiBanner').classList.remove('visible');
  });
}

/* ──────────────────────────────────────────────────────────
   17. INIT
   ────────────────────────────────────────────────────────── */

async function init() {
  bindEvents();
  updateKeyBadge();

  if (!state.apiKey) {
    // Show banner and placeholder
    document.getElementById('apiBanner').classList.add('visible');
    showNeedKey();
    return;
  }

  // Load genres then first page
  await fetchGenres();
  loadPage(1);
}

document.addEventListener('DOMContentLoaded', init);
