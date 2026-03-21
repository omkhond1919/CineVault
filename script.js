/* ============================================================
   CineVault — script.js
   TMDB API key is hardcoded — works for all users automatically.
   Features: live search, category tabs, genre filter, detail
   modal, trailers, star ratings (localStorage), pagination.
   ============================================================ */

/* ── CONFIG ── */
const TMDB_API_KEY = '6ef2e14796c6f35163302815d9c32be1';
const TMDB_BASE    = 'https://api.themoviedb.org/3';
const IMG_W500     = 'https://image.tmdb.org/t/p/w500';
const IMG_W1280    = 'https://image.tmdb.org/t/p/w1280';
const PLACEHOLDER  = 'https://placehold.co/300x450/181828/7a7a9a?text=No+Poster';

/* ── STATE ── */
const state = {
  activeTab    : 'trending',
  activeGenre  : 0,        // 0 = all genres
  searchQuery  : '',
  currentPage  : 1,
  totalPages   : 1,
  genres       : [],
  activeMovieId: null,
  debounce     : null,
  loading      : false,
};

/* ══════════════════════════════════════════════════════════
   TMDB FETCH HELPERS
   ══════════════════════════════════════════════════════════ */

/** Authenticated fetch to TMDB — returns parsed JSON */
async function tmdb(endpoint, params = {}) {
  const url = new URL(`${TMDB_BASE}${endpoint}`);
  url.searchParams.set('api_key', TMDB_API_KEY);
  url.searchParams.set('language', 'en-US');
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));

  const res = await fetch(url.toString());
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.status_message || `HTTP ${res.status}`);
  }
  return res.json();
}

/** Load all movie genres once on startup */
async function fetchGenres() {
  const data = await tmdb('/genre/movie/list');
  state.genres = data.genres || [];
  buildGenreChips();
}

/** Map tab name → TMDB endpoint */
function tabEndpoint(tab) {
  return {
    trending  : '/trending/movie/day',
    popular   : '/movie/popular',
    toprated  : '/movie/top_rated',
    upcoming  : '/movie/upcoming',
    nowplaying: '/movie/now_playing',
  }[tab] || '/movie/popular';
}

/** Fetch a category page, optionally filtered by genre */
async function fetchCategory(tab, page = 1) {
  const params = { page };
  if (state.activeGenre) params.with_genres = state.activeGenre;
  return tmdb(tabEndpoint(tab), params);
}

/** Search movies by query string */
async function fetchSearch(query, page = 1) {
  return tmdb('/search/movie', { query, page, include_adult: false });
}

/** Full movie detail + videos + credits in one request */
async function fetchMovieDetails(id) {
  return tmdb(`/movie/${id}`, { append_to_response: 'videos,credits' });
}

/* ══════════════════════════════════════════════════════════
   RENDERING HELPERS
   ══════════════════════════════════════════════════════════ */

const posterUrl   = path => path ? `${IMG_W500}${path}` : PLACEHOLDER;
const backdropUrl = path => path ? `${IMG_W1280}${path}` : '';

function genreNameById(ids) {
  if (!ids?.length) return '';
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

function tabLabel(tab) {
  return {
    trending  : 'Trending Today',
    popular   : 'Popular Movies',
    toprated  : 'Top Rated',
    upcoming  : 'Upcoming',
    nowplaying: 'Now Playing',
  }[tab] || 'Movies';
}

/* ══════════════════════════════════════════════════════════
   GRID
   ══════════════════════════════════════════════════════════ */

function showSkeletons(count = 8) {
  document.getElementById('movieGrid').innerHTML =
    Array(count).fill('<div class="skeleton-card"></div>').join('');
  document.getElementById('noResults').classList.remove('visible');
  document.getElementById('pagination').innerHTML = '';
}

function renderGrid(movies) {
  const grid = document.getElementById('movieGrid');
  const noResults = document.getElementById('noResults');
  grid.innerHTML = '';

  if (!movies?.length) {
    noResults.classList.add('visible');
    return;
  }
  noResults.classList.remove('visible');

  movies.forEach((movie, i) => {
    const card = buildCard(movie, i);
    grid.appendChild(card);
  });
}

/* ── Build one card DOM element ── */
function buildCard(movie, index) {
  const saved    = getSavedRating(movie.id);
  const score    = movie.vote_average ? movie.vote_average.toFixed(1) : '';
  const genre    = genreNameById(movie.genre_ids || movie.genres?.map(g => g.id));
  const year     = movie.release_date?.slice(0, 4) || '';

  const card = document.createElement('div');
  card.className = 'movie-card';
  card.dataset.id = movie.id;
  // stagger animation delay
  card.style.animationDelay = `${index * 0.04}s`;

  card.innerHTML = `
    <div class="card-poster-wrap">
      <img class="card-poster"
        src="${posterUrl(movie.poster_path)}"
        alt="${escHtml(movie.title)}"
        loading="lazy"
        onerror="this.src='${PLACEHOLDER}'"
      />
      <div class="card-overlay"></div>
      ${year  ? `<span class="card-year">${year}</span>` : ''}
      ${genre ? `<span class="card-genre">${genre}</span>` : ''}
      ${score ? `<span class="card-tmdb-score">★ ${score}</span>` : ''}
    </div>
    <div class="card-body">
      <h3 class="card-title">${escHtml(movie.title)}</h3>
      <div class="card-rating">
        <div class="stars-row" data-movie-id="${movie.id}">
          ${buildStarsHTML(saved, movie.id)}
        </div>
        <span class="rating-display" id="avg-${movie.id}">
          ${saved ? saved + '★' : 'Rate it'}
        </span>
      </div>
    </div>
  `;

  card.querySelector('.card-poster-wrap').addEventListener('click', () => openModal(movie.id));
  card.querySelector('.card-title').addEventListener('click', () => openModal(movie.id));
  attachStarEvents(card.querySelectorAll('.star'), movie.id);

  return card;
}

/* ══════════════════════════════════════════════════════════
   STARS
   ══════════════════════════════════════════════════════════ */

function buildStarsHTML(current, movieId) {
  return [1,2,3,4,5].map(v =>
    `<span class="star ${v <= current ? 'lit' : ''}"
      data-value="${v}" data-movie-id="${movieId}"
      aria-label="${v} star">★</span>`
  ).join('');
}

function attachStarEvents(stars, movieId) {
  const container = stars[0]?.closest('.stars-row, .modal-stars');
  if (!container) return;

  stars.forEach(star => {
    star.addEventListener('mouseenter', () => {
      const val = +star.dataset.value;
      stars.forEach(s => {
        s.classList.remove('lit');
        s.classList.toggle('hovered', +s.dataset.value <= val);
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

/* ══════════════════════════════════════════════════════════
   RATINGS  (persisted in localStorage)
   ══════════════════════════════════════════════════════════ */

const getSavedRating = id => parseInt(localStorage.getItem(`cvr_${id}`)) || 0;

function rateMovie(movieId, rating, starsNodeList) {
  localStorage.setItem(`cvr_${movieId}`, rating);

  // Refresh clicked star row
  starsNodeList.forEach(s => {
    s.classList.remove('hovered');
    s.classList.toggle('lit', +s.dataset.value <= rating);
  });

  // Update card label
  const avgEl = document.getElementById(`avg-${movieId}`);
  if (avgEl) avgEl.textContent = `${rating}★`;

  // Sync modal if it's open for this movie
  if (state.activeMovieId === movieId) {
    document.querySelectorAll('#modalStars .star').forEach(s =>
      s.classList.toggle('lit', +s.dataset.value <= rating)
    );
    document.getElementById('modalAvg').textContent = `Your rating: ${rating} / 5 ★`;
  }

  showToast(`Rated ${rating}★`);
}

/* ══════════════════════════════════════════════════════════
   MAIN LOAD FUNCTION
   ══════════════════════════════════════════════════════════ */

async function loadPage(page = 1) {
  if (state.loading) return;
  state.loading    = true;
  state.currentPage = page;
  showSkeletons();

  try {
    const data = state.searchQuery
      ? await fetchSearch(state.searchQuery, page)
      : await fetchCategory(state.activeTab, page);

    state.totalPages = Math.min(data.total_pages || 1, 500);

    document.getElementById('sectionTitle').textContent =
      state.searchQuery ? `Results for "${state.searchQuery}"` : tabLabel(state.activeTab);

    document.getElementById('resultCount').textContent =
      data.total_results ? `${data.total_results.toLocaleString()} movies` : '';

    renderGrid(data.results);
    renderPagination(state.totalPages, page);
  } catch (err) {
    document.getElementById('movieGrid').innerHTML = `
      <div style="grid-column:1/-1;padding:80px 0;text-align:center;color:var(--muted)">
        <div style="font-size:40px;margin-bottom:16px">⚠️</div>
        <p style="color:var(--accent2);font-size:15px">${escHtml(err.message)}</p>
      </div>`;
  } finally {
    state.loading = false;
  }
}

/* ══════════════════════════════════════════════════════════
   GENRE CHIPS
   ══════════════════════════════════════════════════════════ */

function buildGenreChips() {
  const container = document.getElementById('genreFilters');
  // preserve the "All Genres" chip
  const allChip = container.querySelector('[data-genre="0"]');
  container.innerHTML = '';
  container.appendChild(allChip);

  state.genres.forEach(g => {
    const btn = document.createElement('button');
    btn.className    = 'genre-chip';
    btn.dataset.genre = g.id;
    btn.textContent  = g.name;
    btn.addEventListener('click', () => {
      state.activeGenre = g.id;
      state.currentPage = 1;
      document.querySelectorAll('.genre-chip').forEach(c => c.classList.remove('active'));
      btn.classList.add('active');
      loadPage(1);
    });
    container.appendChild(btn);
  });
}

/* ══════════════════════════════════════════════════════════
   DETAIL MODAL
   ══════════════════════════════════════════════════════════ */

async function openModal(movieId) {
  state.activeMovieId = movieId;

  // Show modal immediately with loading state
  document.getElementById('modalOverlay').classList.add('open');
  document.body.style.overflow = 'hidden';
  document.getElementById('modalTitle').textContent = 'Loading…';
  document.getElementById('modalDesc').textContent  = '';
  document.getElementById('modalBackdrop').src      = '';
  document.getElementById('modalPosterFloat').src   = '';
  document.getElementById('modalCast').innerHTML    = '';
  document.getElementById('modalGenre').textContent = '';
  document.getElementById('modalTagline').textContent = '';
  document.getElementById('trailerBtn').disabled    = true;
  document.getElementById('trailerBtn').textContent = '▶ Watch Trailer';

  try {
    const movie = await fetchMovieDetails(movieId);
    fillModal(movie);
  } catch (err) {
    document.getElementById('modalTitle').textContent = 'Could not load movie';
    document.getElementById('modalDesc').textContent  = err.message;
  }
}

function fillModal(movie) {
  // Backdrop + poster
  const bd = document.getElementById('modalBackdrop');
  if (movie.backdrop_path) {
    bd.src = backdropUrl(movie.backdrop_path);
    bd.alt = movie.title;
  }
  const pf = document.getElementById('modalPosterFloat');
  pf.src = posterUrl(movie.poster_path);
  pf.alt = movie.title;
  pf.onerror = () => { pf.src = PLACEHOLDER; };

  // Text content
  document.getElementById('modalGenre').textContent =
    movie.genres?.map(g => g.name).join(' · ') || '';
  document.getElementById('modalTitle').textContent     = movie.title;
  document.getElementById('modalYear').textContent      = movie.release_date?.slice(0,4) || '';
  document.getElementById('modalRuntime').textContent   = formatRuntime(movie.runtime);
  document.getElementById('modalTmdbRating').textContent =
    movie.vote_average ? `★ ${movie.vote_average.toFixed(1)} TMDB` : '';
  document.getElementById('modalTagline').textContent   = movie.tagline || '';
  document.getElementById('modalDesc').textContent      = movie.overview || 'No description available.';
  document.getElementById('tmdbLink').href              = `https://www.themoviedb.org/movie/${movie.id}`;

  // Info grid
  const director = movie.credits?.crew?.find(p => p.job === 'Director');
  document.getElementById('modalDirector').textContent  = director?.name || '—';
  document.getElementById('modalLanguage').textContent  =
    movie.spoken_languages?.[0]?.english_name || movie.original_language?.toUpperCase() || '—';
  document.getElementById('modalBudget').textContent    = formatMoney(movie.budget);
  document.getElementById('modalRevenue').textContent   = formatMoney(movie.revenue);

  // Cast
  const cast = (movie.credits?.cast || []).slice(0, 8);
  document.getElementById('modalCast').innerHTML = cast.length
    ? cast.map(a => `<span class="cast-chip">${escHtml(a.name)}</span>`).join('')
    : '<span class="cast-chip">—</span>';

  // Star rating
  const saved = getSavedRating(movie.id);
  const modalStars = document.getElementById('modalStars');
  modalStars.innerHTML = buildStarsHTML(saved, movie.id);
  attachStarEvents(modalStars.querySelectorAll('.star'), movie.id);
  document.getElementById('modalAvg').textContent =
    saved ? `Your rating: ${saved} / 5 ★` : 'Click stars to rate';

  // Trailer button
  const trailer = (movie.videos?.results || []).find(
    v => v.site === 'YouTube' && ['Trailer','Teaser'].includes(v.type)
  );
  const btn = document.getElementById('trailerBtn');
  if (trailer) {
    btn.disabled    = false;
    btn.textContent = '▶ Watch Trailer';
    btn.onclick     = () => openTrailer(`https://www.youtube.com/embed/${trailer.key}?autoplay=1`);
  } else {
    btn.disabled    = true;
    btn.textContent = 'No Trailer Available';
  }
}

function closeModal() {
  document.getElementById('modalOverlay').classList.remove('open');
  state.activeMovieId = null;
  document.body.style.overflow = '';
}

/* ══════════════════════════════════════════════════════════
   TRAILER MODAL
   ══════════════════════════════════════════════════════════ */

function openTrailer(embedUrl) {
  document.getElementById('trailerEmbed').innerHTML =
    `<iframe src="${embedUrl}" allowfullscreen allow="autoplay; encrypted-media"></iframe>`;
  document.getElementById('trailerOverlay').classList.add('open');
}

function closeTrailer() {
  document.getElementById('trailerOverlay').classList.remove('open');
  document.getElementById('trailerEmbed').innerHTML = '';
}

/* ══════════════════════════════════════════════════════════
   PAGINATION
   ══════════════════════════════════════════════════════════ */

function renderPagination(totalPages, current) {
  const container = document.getElementById('pagination');
  container.innerHTML = '';
  if (totalPages <= 1) return;

  // Build visible page range with ellipsis
  const pages = [];
  const delta = 2;
  const left  = Math.max(1, current - delta);
  const right = Math.min(totalPages, current + delta);

  if (left > 1) { pages.push(1); if (left > 2) pages.push('…'); }
  for (let i = left; i <= right; i++) pages.push(i);
  if (right < totalPages) { if (right < totalPages - 1) pages.push('…'); pages.push(totalPages); }

  // Prev button
  const prev = mkBtn('‹ Prev', current === 1);
  prev.addEventListener('click', () => goPage(current - 1));
  container.appendChild(prev);

  // Page number buttons
  pages.forEach(p => {
    if (p === '…') {
      const s = document.createElement('span');
      s.className   = 'page-ellipsis';
      s.textContent = '…';
      container.appendChild(s);
      return;
    }
    const btn = mkBtn(p, false, p === current);
    btn.addEventListener('click', () => goPage(p));
    container.appendChild(btn);
  });

  // Next button
  const next = mkBtn('Next ›', current === totalPages);
  next.addEventListener('click', () => goPage(current + 1));
  container.appendChild(next);
}

function mkBtn(label, disabled = false, active = false) {
  const btn = document.createElement('button');
  btn.className   = 'page-btn' + (active ? ' active' : '');
  btn.textContent = label;
  btn.disabled    = disabled;
  return btn;
}

function goPage(page) {
  loadPage(page);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ══════════════════════════════════════════════════════════
   SEARCH  (450ms debounce)
   ══════════════════════════════════════════════════════════ */

function handleSearch(e) {
  const q = e.target.value.trim();
  const clearBtn = document.getElementById('clearSearch');
  const spinner  = document.getElementById('searchSpinner');

  clearBtn.classList.toggle('visible', q.length > 0);
  clearTimeout(state.debounce);

  if (!q) {
    state.searchQuery = '';
    spinner.classList.remove('spin');
    loadPage(1);
    return;
  }

  spinner.classList.add('spin');
  state.debounce = setTimeout(() => {
    state.searchQuery = q;
    state.currentPage = 1;
    spinner.classList.remove('spin');
    loadPage(1);
  }, 450);
}

/* ══════════════════════════════════════════════════════════
   TOAST
   ══════════════════════════════════════════════════════════ */

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._t);
  t._t = setTimeout(() => t.classList.remove('show'), 2600);
}

/* ══════════════════════════════════════════════════════════
   UTILITY
   ══════════════════════════════════════════════════════════ */

function escHtml(str) {
  return String(str)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

/* ══════════════════════════════════════════════════════════
   EVENT BINDINGS
   ══════════════════════════════════════════════════════════ */

function bindEvents() {
  // Live search
  document.getElementById('searchInput').addEventListener('input', handleSearch);

  // Clear search button
  document.getElementById('clearSearch').addEventListener('click', () => {
    document.getElementById('searchInput').value = '';
    document.getElementById('clearSearch').classList.remove('visible');
    document.getElementById('searchSpinner').classList.remove('spin');
    clearTimeout(state.debounce);
    state.searchQuery = '';
    state.currentPage = 1;
    loadPage(1);
  });

  // Category tabs
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.classList.contains('active')) return;
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.activeTab   = btn.dataset.tab;
      state.searchQuery = '';
      state.currentPage = 1;
      document.getElementById('searchInput').value = '';
      document.getElementById('clearSearch').classList.remove('visible');
      loadPage(1);
    });
  });

  // "All Genres" chip
  document.querySelector('.genre-chip[data-genre="0"]').addEventListener('click', e => {
    state.activeGenre = 0;
    state.currentPage = 1;
    document.querySelectorAll('.genre-chip').forEach(c => c.classList.remove('active'));
    e.currentTarget.classList.add('active');
    loadPage(1);
  });

  // Close detail modal
  document.getElementById('modalClose').addEventListener('click', closeModal);
  document.getElementById('modalOverlay').addEventListener('click', e => {
    if (e.target === e.currentTarget) closeModal();
  });

  // Close trailer modal
  document.getElementById('trailerClose').addEventListener('click', closeTrailer);
  document.getElementById('trailerOverlay').addEventListener('click', e => {
    if (e.target === e.currentTarget) closeTrailer();
  });

  // Escape key closes top-most modal
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (document.getElementById('trailerOverlay').classList.contains('open')) closeTrailer();
    else if (document.getElementById('modalOverlay').classList.contains('open')) closeModal();
  });
}

/* ══════════════════════════════════════════════════════════
   INIT
   ══════════════════════════════════════════════════════════ */

async function init() {
  bindEvents();
  await fetchGenres();   // load genre list first, then show movies
  await loadPage(1);     // show trending immediately
}

document.addEventListener('DOMContentLoaded', init);
