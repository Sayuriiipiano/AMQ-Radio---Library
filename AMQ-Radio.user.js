// ==UserScript==
// @name         AMQ Radio - Full Music Library
// @namespace    https://animemusicquiz.com/
// @version      2.4.4
// @description  Full anime music library, playlists, favorites and music player for AMQ.
// @author       Sayuriii
// @match        https://animemusicquiz.com/*
// @updateURL    https://raw.githubusercontent.com/Sayuriiipiano/AMQ-Radio---Library/main/AMQ-Radio.user.js
// @downloadURL  https://raw.githubusercontent.com/Sayuriiipiano/AMQ-Radio---Library/main/AMQ-Radio.user.js
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
    "use strict";

    // ============================================================
    // CONFIGURATION
    // ============================================================

    const STORAGE_KEY = "amqRadioData_v2";

  const state = {
    songs: [],
    filteredSongs: [],
    queue: [],
    queueIndex: -1,
    queueShuffle: false,
    currentSong: null,

    favorites: [],
playlists: [],
songNotes: {},
recentlyPlayed: [],

recentlyAdded: [],
knownSongIds: [],
recentlyAddedInitialized: false,

    search: "",
    type: "all",
    searchScope: "all",
    songType: "all",
    year: "all",
    season: "all",
    sort: "anime",
    displayField: "title",
    animeTitleLanguage: "english",

    mediaMode: "image",

    shuffle: false,
    repeat: false,
    watchedOnly: true,

    initialized: false,
    libraryReady: false,
    pendingPlayback: false,

    // Browsing selections
    selectedArtist: null,
    selectedAnime: null,
    selectedSeason: null,

    // Navigation history for the Back button
    browseHistory: [],

    currentView: "library"
};

    const mediaCache = new Map();
    const pendingMediaRequests = new Set();

    const ARTWORK_CACHE_KEY = "amqRadioArtwork_v1";
    const artworkCache = new Map();
    const artworkPending = new Set();
    const artworkFailed = new Set();
    let artworkCacheLoaded = false;

    let audio;
    let video;

    // ============================================================
    // STORAGE
    // ============================================================

  function loadStorage() {
    state.watchedOnly = true;

    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));

        if (!saved) return;

        state.favorites = saved.favorites || [];
        state.playlists = saved.playlists || [];

        state.mediaMode = "image";

        state.animeTitleLanguage =
            saved.animeTitleLanguage === "romaji"
                ? "romaji"
                : "english";

        state.playlists.forEach(playlist => {
            if (!Array.isArray(playlist.songs)) {
                playlist.songs = [];
            }
        });

        if (
            saved.songNotes &&
            typeof saved.songNotes === "object" &&
            !Array.isArray(saved.songNotes)
        ) {
            state.songNotes = {};

            Object.keys(saved.songNotes).forEach(id => {
                if (typeof saved.songNotes[id] === "string") {
                    state.songNotes[id] = saved.songNotes[id];
                }
            });
        }

        // Recently Played: restore up to 100 unique song IDs.
        if (Array.isArray(saved.recentlyPlayed)) {
            state.recentlyPlayed = [
                ...new Set(
                    saved.recentlyPlayed
                        .filter(id =>
                            typeof id === "string" ||
                            typeof id === "number"
                        )
                        .map(String)
                )
            ].slice(0, 100);
        }

        // Recently Added: restore tracked song IDs.
        if (Array.isArray(saved.recentlyAdded)) {
            state.recentlyAdded = [
                ...new Set(
                    saved.recentlyAdded
                        .filter(id =>
                            typeof id === "string" ||
                            typeof id === "number"
                        )
                        .map(String)
                )
            ];
        }

        // Known songs: restore IDs used for detecting future additions.
        if (Array.isArray(saved.knownSongIds)) {
            state.knownSongIds = [
                ...new Set(
                    saved.knownSongIds
                        .filter(id =>
                            typeof id === "string" ||
                            typeof id === "number"
                        )
                        .map(String)
                )
            ];
        }

        state.recentlyAddedInitialized =
            saved.recentlyAddedInitialized === true;

    } catch (error) {
        console.error("[AMQ Radio] Storage loading failed:", error);
    }
}

function saveStorage() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
            favorites: state.favorites,
            playlists: state.playlists,
            mediaMode: state.mediaMode,
            animeTitleLanguage: state.animeTitleLanguage,
            songNotes: state.songNotes,
            recentlyPlayed: state.recentlyPlayed,
recentlyAdded: state.recentlyAdded,
knownSongIds: state.knownSongIds,
recentlyAddedInitialized: state.recentlyAddedInitialized
        }));
    } catch (error) {
        console.error("[AMQ Radio] Storage saving failed:", error);
    }
}

    // ============================================================
    // INITIALIZATION
    // ============================================================

    function initialize() {
        if (state.initialized) return;

        if (!document.body) {
            setTimeout(initialize, 1000);
            return;
        }

        state.initialized = true;

        loadStorage();

        createAudio();
        createVideo();
        createStyles();
        createInterface();

        installMediaListener();
        installKeyboardShortcuts();

        waitForLibrary();

        console.log("[AMQ Radio] Initialized.");
    }

    function waitForLibrary() {
        const loadingScreen = document.getElementById("loadingScreen");

        if (
            !window.expandLibrary ||
            !expandLibrary.library ||
            !expandLibrary.library.filterApplier ||
            !loadingScreen ||
            loadingScreen.className !== "gamePage hidden"
        ) {
            setTimeout(waitForLibrary, 2000);
            return;
        }

        try {
            expandLibrary.library.setup(() => {
                rebuildLibrary();
            });
        } catch (error) {
            console.error("[AMQ Radio] Library initialization failed:", error);
            setTimeout(waitForLibrary, 3000);
        }
    }

    // ============================================================
    // AUDIO AND VIDEO ELEMENTS
    // ============================================================

    function createAudio() {
        audio = document.createElement("audio");
        audio.id = "amqRadioAudio";
        audio.preload = "auto";

        audio.addEventListener("ended", onSongEnded);
        audio.addEventListener("play", updatePlayerButtons);
        audio.addEventListener("pause", updatePlayerButtons);
        audio.addEventListener("timeupdate", updateProgress);
        audio.addEventListener("loadedmetadata", updateProgress);

        document.body.appendChild(audio);
    }

    function createVideo() {
        video = document.createElement("video");
        video.id = "amqRadioVideo";

        video.controls = true;
        video.playsInline = true;
        video.preload = "metadata";

        video.addEventListener("ended", onSongEnded);
        video.addEventListener("play", () => {
            audio.pause();
            updatePlayerButtons();
        });

        video.addEventListener("pause", updatePlayerButtons);
        video.addEventListener("timeupdate", updateProgress);
        video.addEventListener("loadedmetadata", updateProgress);

        video.addEventListener("error", () => {
            const status = document.getElementById("amqRadioVideoStatus");

            if (status && state.mediaMode === "video") {
                status.textContent =
                    "The browser couldn't play this video URL.";
            }

            updatePlayerButtons();
        });
    }

    function getActiveMedia() {
        return state.mediaMode === "video" &&
            video &&
            video.style.display !== "none" &&
            video.src
                ? video
                : audio;
    }

    // ============================================================
// PLAYBACK
// ============================================================

function addToRecentlyPlayed(song) {
    if (!song || song.annSongId == null) return;

    const songId = String(song.annSongId);

    state.recentlyPlayed = [
        songId,
        ...state.recentlyPlayed.filter(id => String(id) !== songId)
    ].slice(0, 100);

    saveStorage();

    // Refresh the history if it is currently visible.
    if (state.currentView === "recentlyPlayed") {
        renderCurrentView();
    }
}

function playSong(song) {
    if (!song) return;

    state.currentSong = song;
    state.pendingPlayback = true;

    audio.pause();
    video.pause();

    updateNowPlaying();
    updateSongRows();
    updateDashboardMedia();

    if (state.mediaMode === "video") {
        if (song.video720 || song.video480) {
            startVideo(song.video720 || song.video480);
            return;
        }

        if (song.mp3Link || song.mp3) {
            startAudio(song.mp3Link || song.mp3);
        }

        if (!song.video720 && !song.video480) {
            fetchSong(song);
        }

        return;
    }

    if (song.mp3Link || song.mp3) {
        startAudio(song.mp3Link || song.mp3);
    } else {
        fetchSong(song);
    }
}

function startAudio(url) {
    if (!url) return;

    const song = state.currentSong;

    video.pause();

    audio.src = url;
    audio.load();

    audio.play().then(() => {
        state.pendingPlayback = false;
        addToRecentlyPlayed(song);
    }).catch(error => {
        state.pendingPlayback = false;
        console.warn("[AMQ Radio] Audio playback error:", error);
    });

    updatePlayerButtons();
}

function startVideo(url) {
    if (!url) return;

    const song = state.currentSong;

    audio.pause();

    video.style.display = "block";

    if (video.src !== url) {
        video.src = url;
        video.load();
    }

    video.play().then(() => {
        state.pendingPlayback = false;
        addToRecentlyPlayed(song);
    }).catch(error => {
        state.pendingPlayback = false;

        const status = document.getElementById("amqRadioVideoStatus");

        if (status) {
            status.textContent =
                "Press play on the video if automatic playback was blocked.";
        }

        console.warn("[AMQ Radio] Video playback error:", error);
    });

    updatePlayerButtons();
}

function fetchSong(song) {
    requestSongInfo(song, true);
}

function togglePlayback() {
    if (!state.currentSong) {
        if (state.queue.length) {
            playQueueIndex(0);
        } else if (state.filteredSongs.length) {
            playSong(state.filteredSongs[0]);
        }

        return;
    }

    const active = getActiveMedia();

    if (!active.src) {
        playSong(state.currentSong);
        return;
    }

    if (active.paused) {
        active.play().catch(console.warn);
    } else {
        active.pause();
    }

    updatePlayerButtons();
}

function onSongEnded() {
    const active = getActiveMedia();

    if (state.repeat && state.currentSong) {
        active.currentTime = 0;
        active.play().catch(console.warn);
        return;
    }

    playNext();
}

function getActivePlaybackSongs() {
    const view = state.currentView || "library";

    if (view === "favorites") {
        return getFavoriteSongs();
    }

    if (view === "recentlyPlayed") {
        return getRecentlyPlayedSongs();
    }

    if (view === "recentlyAdded") {
        return getRecentlyAddedSongs();
    }

    if (view === "artist") {
        return getArtistSongs(state.selectedArtist);
    }

    if (view === "anime") {
        return getAnimeSongs(state.selectedAnime);
    }

    if (view === "season") {
        return getSeasonSongs(state.selectedSeason);
    }

    if (view === "library") {
        return state.filteredSongs;
    }

    return [];
}
function playNext() {
    // Continue through the current queue.
    if (state.queue.length && state.queueIndex < state.queue.length - 1) {
        playQueueIndex(state.queueIndex + 1);
        return;
    }

    // Reshuffle the playlist when its shuffled queue ends.
    if (state.queue.length && state.queueShuffle) {
        const shuffled = [...state.queue];

        for (let i = shuffled.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));

            [shuffled[i], shuffled[j]] =
                [shuffled[j], shuffled[i]];
        }

        // Avoid immediately repeating the previous song.
        if (
            shuffled.length > 1 &&
            String(shuffled[0].annSongId) ===
            String(state.currentSong?.annSongId)
        ) {
            [shuffled[0], shuffled[1]] =
                [shuffled[1], shuffled[0]];
        }

        state.queue = shuffled;
        state.queueIndex = -1;

        playQueueIndex(0);
        return;
    }

    // Don't jump from an exhausted queue into the library.
    if (state.queue.length) return;

    if (state.shuffle) {
        playRandom();
        return;
    }

    const songs = getActivePlaybackSongs();

    if (!songs.length) return;

    if (!state.currentSong) {
        playSong(songs[0]);
        return;
    }

    const index = songs.findIndex(
        song => String(song.annSongId) ===
            String(state.currentSong.annSongId)
    );

    playSong(songs[(index + 1) % songs.length]);
}

function playPrevious() {
    const active = getActiveMedia();

    if (active.currentTime > 3) {
        active.currentTime = 0;
        return;
    }

    if (state.queue.length) {
        if (state.queueIndex > 0) {
            playQueueIndex(state.queueIndex - 1);
        }

        return;
    }

    const songs = getActivePlaybackSongs();

    const index = songs.findIndex(
        song => state.currentSong &&
            String(song.annSongId) ===
            String(state.currentSong.annSongId)
    );

    if (index > 0) {
        playSong(songs[index - 1]);
    }
}

function playRandom() {
    const songs = getActivePlaybackSongs();

    if (!songs.length) return;

    let availableSongs = songs;

    if (songs.length > 1 && state.currentSong) {
        const filtered = songs.filter(
            song => String(song.annSongId) !==
                String(state.currentSong.annSongId)
        );

        if (filtered.length) {
            availableSongs = filtered;
        }
    }

    const song = availableSongs[
        Math.floor(Math.random() * availableSongs.length)
    ];

    playSong(song);
}

    // ============================================================
    // MEDIA URL HANDLING
    // ============================================================

    function installMediaListener() {
        if (!window.Listener) return;

        try {
            new Listener("answer results", function (payload) {
                try {
                    collectMediaFromResults(payload);
                } catch (error) {
                    console.warn("[AMQ Radio] Could not read answer results:", error);
                }
            }).bindListener();
        } catch (error) {
            console.warn("[AMQ Radio] Media listener unavailable:", error);
        }
    }

    function collectMediaFromResults(payload) {
        if (!payload) return;

        const visited = new Set();

        function walk(object, depth) {
            if (!object || typeof object !== "object") return;
            if (depth > 10 || visited.has(object)) return;

            visited.add(object);

            if (object.songInfo) {
                const info = object.songInfo;
                const id = info.annSongId;

                if (id && info.videoTargetMap) {
                    storeVideoMap(id, info.videoTargetMap);
                }
            }

            if (object.annSongId && object.videoTargetMap) {
                storeVideoMap(object.annSongId, object.videoTargetMap);
            }

            if (Array.isArray(object)) {
                object.forEach(item => walk(item, depth + 1));
            } else {
                Object.values(object).forEach(value => walk(value, depth + 1));
            }
        }

        walk(payload, 0);
    }

    function normalizeMediaURL(rawUrl) {
        if (!rawUrl) return null;

        let url = rawUrl;

        if (typeof url === "object") {
            url = url.url || url.src || url.fileName || url.filename;
        }

        if (typeof url !== "string") return null;

        try {
            if (
                window.videoResolver &&
                typeof videoResolver.formatUrl === "function"
            ) {
                const formatted = videoResolver.formatUrl(url);

                if (typeof formatted === "string" && formatted) {
                    url = formatted;
                }
            }
        } catch (error) {
            // Keep the original URL if AMQ's formatter rejects it.
        }

        if (
            url.startsWith("http://") ||
            url.startsWith("https://") ||
            url.startsWith("blob:")
        ) {
            return url;
        }

        // formatUrl() left a bare file name (e.g. "abc123.webm"): build the URL
        // from AMQ's own host table, the same way the MP3 link is built.
        if (/^[\w.-]+\.(webm|mp4|mp3)$/i.test(url)) {
            const host = window.videoResolver &&
                videoResolver.CATBOX_ENDPOINTS &&
                videoResolver.CATBOX_ENDPOINTS[videoResolver.targetHost];

            if (host) return host + url;
        }

        return null;
    }

    function extractVideoLinks(map) {
        const links = {
            mp3: null,
            video720: null,
            video480: null
        };

        if (!map || typeof map !== "object") return links;

        function classify(key, value) {
            const name = String(key).toLowerCase();

            const url = normalizeMediaURL(value);

            if (!url) return;

            if (
                name === "0" ||
                name.includes("mp3") ||
                name.includes("audio")
            ) {
                links.mp3 = links.mp3 || url;
                return;
            }

            if (
                name.includes("720") ||
                name.includes("720p")
            ) {
                links.video720 = links.video720 || url;
                return;
            }

            if (
                name.includes("480") ||
                name.includes("480p")
            ) {
                links.video480 = links.video480 || url;
            }
        }

        function walk(object, depth) {
            if (!object || typeof object !== "object" || depth > 8) return;

            for (const [key, value] of Object.entries(object)) {
                if (typeof value === "string") {
                    classify(key, value);
                } else if (value && typeof value === "object") {
                    const directURL =
                        value.url ||
                        value.src ||
                        value.fileName ||
                        value.filename;

                    if (directURL) {
                        classify(key, directURL);
                    }

                    walk(value, depth + 1);
                }
            }
        }

        // Prefer the host AMQ currently resolves URLs for (first match wins),
        // so a file name from another host is never formatted for the wrong one.
        const preferredHosts = [
            window.videoResolver && videoResolver.targetHost,
            "catbox"
        ];

        preferredHosts.forEach(host => {
            if (host && map[host] && typeof map[host] === "object") {
                walk(map[host], 1);
            }
        });

        walk(map, 0);

        return links;
    }

    // AMQ's library entries carry ready-made links per song:
    // examples = { mp3: "...", 720: "...", 480: "..." }
    function getEntryMediaLinks(entry, details) {
        const links = { mp3: null, video720: null, video480: null };

        const sources = [
            entry && entry.examples,
            details && details.examples,
            entry && entry.videoTargetMap,
            details && details.videoTargetMap
        ];

        sources.forEach(source => {
            if (!source || typeof source !== "object") return;

            const found = extractVideoLinks(source);

            Object.keys(links).forEach(field => {
                links[field] = links[field] || found[field];
            });
        });

        return links;
    }

    function storeVideoMap(id, map) {
        if (!id || !map) return;

        const allLinks = extractVideoLinks(map);

        if (!allLinks.mp3 && !allLinks.video720 && !allLinks.video480) return;

        const links = {};

        Object.keys(allLinks).forEach(field => {
            if (allLinks[field]) links[field] = allLinks[field];
        });

        const key = String(id);
        const existing = mediaCache.get(key) || {};

        mediaCache.set(key, {
            ...existing,
            ...links
        });

        const song = state.songs.find(
            item => String(item.annSongId) === key
        );

        if (song) {
            Object.assign(song, links);

            refreshVisibleSongLinks(song);

            if (isCurrentSong(song)) {
                updateDashboardMedia();
            }
        }
    }

    const songInfoQueue = [];
    const songInfoInFlight = [];
    const songInfoRequested = new Set();
    const playbackWanted = new Set();
    let songInfoBusy = false;
    let songInfoWaiting = false;
    let songInfoSampleLogged = false;
    let rowObserver = null;

    function isCurrentSong(song) {
        return !!state.currentSong &&
            !!song &&
            String(state.currentSong.annSongId) === String(song.annSongId);
    }

    // Background loading of the video/MP3 links for the songs on screen.
    // One request at a time, so responses can never be mixed up.
    function queueSongInfo(song) {
        if (!song || !song.annSongId) return;
        if (song.video720 || song.video480) return;

        const key = String(song.annSongId);

        if (
            songInfoRequested.has(key) ||
            pendingMediaRequests.has(key) ||
            songInfoQueue.some(item => String(item.annSongId) === key)
        ) {
            return;
        }

        songInfoQueue.push(song);
        processSongInfoQueue();
    }

    function dequeueSongInfo(id) {
        const index = songInfoQueue.findIndex(
            item => String(item.annSongId) === String(id)
        );

        if (index !== -1) songInfoQueue.splice(index, 1);
    }

    function processSongInfoQueue() {
        if (songInfoBusy || !songInfoQueue.length) return;

        // A playback request is in progress: let it finish first.
        if (songInfoInFlight.length) {
            if (!songInfoWaiting) {
                songInfoWaiting = true;

                setTimeout(() => {
                    songInfoWaiting = false;
                    processSongInfoQueue();
                }, 250);
            }

            return;
        }

        const song = songInfoQueue.shift();

        songInfoRequested.add(String(song.annSongId));
        songInfoBusy = true;

        const done = () => {
            songInfoBusy = false;
            setTimeout(processSongInfoQueue, 120);
        };

        if (!requestSongInfo(song, false, done)) done();
    }

    function observeSongRowsForMedia(container, songs) {
        if (rowObserver) rowObserver.disconnect();

        if (!("IntersectionObserver" in window)) return;

        const byId = new Map(
            songs.map(song => [String(song.annSongId), song])
        );

        rowObserver = new IntersectionObserver(entries => {
            entries.forEach(entry => {
                const id = entry.target.dataset.id;
                const song = byId.get(id);

                if (!song) return;

                if (entry.isIntersecting) {
                    queueSongInfo(song);
                } else {
                    dequeueSongInfo(id);
                }
            });
        }, { root: container, rootMargin: "300px 0px" });

        container.querySelectorAll(".amqRadioSong").forEach(row => {
            rowObserver.observe(row);
        });
    }

    function requestSongInfo(song, forPlayback = false, onDone = null) {
        if (!song || !song.annSongId) return false;

        const key = String(song.annSongId);

        if (pendingMediaRequests.has(key)) {
            // Already on its way (e.g. background loading): start playback
            // when that response arrives.
            if (forPlayback) playbackWanted.add(key);

            return false;
        }

        if (!window.Listener || !window.socket || !window.videoResolver) {
            console.warn("[AMQ Radio] AMQ media components unavailable.");
            return false;
        }

        pendingMediaRequests.add(key);
        songInfoInFlight.push(key);

        if (forPlayback) playbackWanted.add(key);

        let finished = false;
        let timeout = null;

        const finish = () => {
            if (finished) return false;

            finished = true;
            clearTimeout(timeout);

            pendingMediaRequests.delete(key);

            const index = songInfoInFlight.indexOf(key);

            if (index !== -1) songInfoInFlight.splice(index, 1);

            if (onDone) onDone();

            return true;
        };

        const listener = new Listener("get song extended info", function (payload) {
            const answeredId =
                payload?.annSongId ??
                payload?.songInfo?.annSongId ??
                payload?.data?.annSongId;

            const hasId = answeredId !== undefined && answeredId !== null;

            // Another song's response: keep waiting for our own.
            if (hasId && String(answeredId) !== key) {
                return;
            }

            // No id in the response: only the oldest request in flight owns it.
            if (!hasId && songInfoInFlight[0] !== key) {
                return;
            }

            this.unbindListener();

            const wantsPlayback = playbackWanted.has(key);

            playbackWanted.delete(key);

            if (!finish()) return;

            if (!songInfoSampleLogged) {
                songInfoSampleLogged = true;

                console.log(
                    "[AMQ Radio] Sample 'get song extended info' response:",
                    payload
                );
            }

            if (!payload || payload.success === false) {
                console.warn("[AMQ Radio] Could not fetch song information:", song);

                if (wantsPlayback && isCurrentSong(song)) {
                    state.pendingPlayback = false;
                }

                return;
            }

            if (payload.fileName) {
                const host = videoResolver.CATBOX_ENDPOINTS?.[
                    videoResolver.targetHost
                ];

                if (host) {
                    song.mp3Link = host + payload.fileName;
                }
            }

       const possibleMaps = [
    payload.fileNameMap,
    payload.videoTargetMap,
    payload.songInfo?.fileNameMap,
    payload.songInfo?.videoTargetMap,
    payload.urls,
    payload.data?.fileNameMap,
    payload.data?.videoTargetMap
];

            for (const map of possibleMaps) {
                if (map) {
                    const links = extractVideoLinks(map);

                    Object.keys(links).forEach(field => {
                        if (links[field]) song[field] = links[field];
                    });
                }
            }

            if (!song.mp3Link && song.mp3) {
                song.mp3Link = song.mp3;
            }

            const fetched = {};

            ["mp3Link", "mp3", "video720", "video480"].forEach(field => {
                if (song[field]) fetched[field] = song[field];
            });

            if (Object.keys(fetched).length) {
                mediaCache.set(key, {
                    ...(mediaCache.get(key) || {}),
                    ...fetched
                });
            }

            const cached = mediaCache.get(key);

            if (cached) {
                Object.assign(song, cached);
            }

            refreshVisibleSongLinks(song);

            // Only the song that is selected NOW may start playing.
            if (wantsPlayback && isCurrentSong(song)) {
                if (state.mediaMode === "video") {
                    const videoURL = song.video720 || song.video480;

                    if (videoURL) {
                        updateDashboardMedia();
                        startVideo(videoURL);
                    } else if (song.mp3Link || song.mp3) {
                        updateDashboardMedia();
                        startAudio(song.mp3Link || song.mp3);

                        const status =
                            document.getElementById("amqRadioVideoStatus");

                        if (status) {
                            status.textContent =
                                "No video available. Playing audio instead.";
                        }
                    } else {
                        state.pendingPlayback = false;
                    }
                } else if (song.mp3Link || song.mp3) {
                    startAudio(song.mp3Link || song.mp3);
                } else {
                    state.pendingPlayback = false;
                }
            }

            if (isCurrentSong(song)) {
                updateDashboardMedia();
            }
        });

        listener.bindListener();

        timeout = setTimeout(() => {
            try {
                listener.unbindListener();
            } catch (error) {
                // Already unbound.
            }

            playbackWanted.delete(key);

            if (finish() && forPlayback && isCurrentSong(song)) {
                state.pendingPlayback = false;
            }
        }, 8000);

        socket.sendCommand({
            type: "library",
            command: "get song extended info",
            data: {
                annSongId: song.annSongId,
                includeFileNames: true
            }
        });

        return true;
    }

   function refreshVisibleSongLinks(song) {
    document.querySelectorAll(".amqRadioSong").forEach(row => {
        if (row.dataset.id !== String(song.annSongId)) return;

        const links = row.querySelector(".amqRadioMediaLinks");

        if (links) {
            links.innerHTML = createMediaLinkHTML(song);
        }
    });

    // Refresh top-player links if this is the currently playing song.
    if (
        state.currentSong &&
        String(state.currentSong.annSongId) === String(song.annSongId)
    ) {
        updateNowPlaying();
    }
}

    function createMediaLinkHTML(song, compact = false) {
    const links = [];

    const mp3 = song.mp3Link || song.mp3;

    if (mp3) {
        links.push(`
            <span class="amqRadioMediaItem">
                <a href="${escapeHTML(mp3)}"
                   target="_blank"
                   rel="noopener"
                   class="amqRadioMediaLink">🎵 MP3</a>
                <button class="amqRadioCopyButton"
                        data-copy-url="${escapeHTML(mp3)}"
                        title="Copy MP3 link">⧉</button>
            </span>
        `);
    }

    if (song.video720) {
        links.push(`
            <span class="amqRadioMediaItem">
                <a href="${escapeHTML(song.video720)}"
                   target="_blank"
                   rel="noopener"
                   class="amqRadioMediaLink">${compact ? "🎬 720p" : "🎬 VIDEO 720p"}</a>
                <button class="amqRadioCopyButton"
                        data-copy-url="${escapeHTML(song.video720)}"
                        title="Copy 720p link">⧉</button>
            </span>
        `);
    }

    if (song.video480) {
        links.push(`
            <span class="amqRadioMediaItem">
                <a href="${escapeHTML(song.video480)}"
                   target="_blank"
                   rel="noopener"
                   class="amqRadioMediaLink">${compact ? "🎬 480p" : "🎬 VIDEO 480p"}</a>
                <button class="amqRadioCopyButton"
                        data-copy-url="${escapeHTML(song.video480)}"
                        title="Copy 480p link">⧉</button>
            </span>
        `);
    }

    return links.join("");
}

    // ============================================================
    // DASHBOARD MEDIA
    // ============================================================

    function setMediaMode(mode) {
        state.mediaMode = mode === "video" ? "video" : "image";

        saveStorage();

        updateDashboardMedia();

        if (state.mediaMode === "video" && state.currentSong) {
            const song = state.currentSong;

            if (song.video720 || song.video480) {
                startVideo(song.video720 || song.video480);
            } else {
                requestSongInfo(song, true);
            }
        } else {
            const resumeTime = video.currentTime;

            video.pause();

            if (
                state.currentSong &&
                audio.paused &&
                resumeTime > 0
            ) {
                const song = state.currentSong;
                const mp3 = song.mp3Link || song.mp3;

                if (mp3) {
                    // audio.src may still belong to an earlier song if the
                    // current one was played in video mode.
                    if (audio.src !== mp3) {
                        audio.src = mp3;
                        audio.load();
                    }

                    audio.currentTime = resumeTime;
                    audio.play().catch(console.warn);
                } else {
                    requestSongInfo(song, true);
                }
            }
        }

        updatePlayerButtons();
    }

    function updateDashboardMedia() {
        const song = state.currentSong;

        const artwork = document.getElementById("amqRadioArtwork");
        const placeholder = document.getElementById("amqRadioVisualPlaceholder");
        const status = document.getElementById("amqRadioVideoStatus");

        if (!artwork || !placeholder || !status) return;

        const imageButton = document.getElementById("amqRadioImageMode");
        const videoButton = document.getElementById("amqRadioVideoMode");

        if (imageButton) {
            imageButton.classList.toggle("active", state.mediaMode === "image");
        }

        if (videoButton) {
            videoButton.classList.toggle("active", state.mediaMode === "video");
        }

        if (!song) {
            artwork.style.display = "none";
            video.style.display = "none";
            placeholder.style.display = "flex";
            status.textContent = "";
            return;
        }

        if (state.mediaMode === "image") {
            video.pause();
            video.style.display = "none";

            const artworkURL = getSongArtwork(song);

            if (artworkURL) {
                if (artwork.getAttribute("src") !== artworkURL) {
                    artwork.src = artworkURL;
                }

                artwork.style.display = "block";
                placeholder.style.display = "none";

                artwork.onerror = () => {
                    artwork.style.display = "none";
                    placeholder.style.display = "flex";
                    status.textContent = "Cover could not be loaded.";
                };

                status.textContent = "";
            } else {
                artwork.style.display = "none";
                placeholder.style.display = "flex";

                const key = artworkKey(song);

                status.textContent = artworkFailed.has(key)
                    ? "No cover found."
                    : "Looking up cover...";

                lookupArtwork(song);
            }

            return;
        }

        artwork.style.display = "none";

        const videoURL = song.video720 || song.video480;

        if (!videoURL) {
            video.pause();
            video.style.display = "none";
            placeholder.style.display = "flex";
            status.textContent = "No video available yet.";

            return;
        }

        placeholder.style.display = "none";
        video.style.display = "block";

        if (video.src !== videoURL) {
            video.src = videoURL;
            video.load();
        }

        status.textContent = song.video720
            ? "Video available · 720p"
            : "Video available · 480p";
    }

    // ------------------------------------------------------------
    // Cover lookup (official cover art from AniList, Jikan as fallback)
    // ------------------------------------------------------------

    function loadArtworkCache() {
        if (artworkCacheLoaded) return;

        artworkCacheLoaded = true;

        try {
            const saved = JSON.parse(localStorage.getItem(ARTWORK_CACHE_KEY));

            if (saved && typeof saved === "object") {
                Object.keys(saved).forEach(key => {
                    if (typeof saved[key] === "string") {
                        artworkCache.set(key, saved[key]);
                    }
                });
            }
        } catch (error) {
            console.warn("[AMQ Radio] Cover cache loading failed:", error);
        }
    }

    function saveArtworkCache() {
        try {
            localStorage.setItem(
                ARTWORK_CACHE_KEY,
                JSON.stringify(Object.fromEntries(artworkCache))
            );
        } catch (error) {
            console.warn("[AMQ Radio] Cover cache saving failed:", error);
        }
    }

    function artworkKey(song) {
        return String(
            (song && (song.animeRomaji || song.animeEnglish)) || ""
        ).trim().toLowerCase();
    }

    function getSongArtwork(song) {
        if (!song) return null;
        if (song.artwork) return song.artwork;

        loadArtworkCache();

        return artworkCache.get(artworkKey(song)) || null;
    }

    async function fetchAniListCover(title) {
        const response = await fetch("https://graphql.anilist.co", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Accept": "application/json"
            },
            body: JSON.stringify({
                query: "query ($search: String) { Media(search: $search, type: ANIME) { coverImage { extraLarge large } } }",
                variables: { search: title }
            })
        });

        if (!response.ok) return null;

        const json = await response.json();
        const cover = json?.data?.Media?.coverImage;

        return cover?.extraLarge || cover?.large || null;
    }

    async function fetchJikanCover(title) {
        const response = await fetch(
            "https://api.jikan.moe/v4/anime?limit=1&q=" +
            encodeURIComponent(title)
        );

        if (!response.ok) return null;

        const json = await response.json();
        const images = json?.data?.[0]?.images;

        return images?.jpg?.large_image_url ||
            images?.webp?.large_image_url ||
            images?.jpg?.image_url ||
            null;
    }

    async function lookupArtwork(song) {
        const key = artworkKey(song);

        loadArtworkCache();

        if (
            !key ||
            artworkCache.has(key) ||
            artworkPending.has(key) ||
            artworkFailed.has(key)
        ) {
            return;
        }

        artworkPending.add(key);

        const titles = [...new Set(
            [song.animeRomaji, song.animeEnglish].filter(Boolean)
        )];

        let url = null;

        for (const fetcher of [fetchAniListCover, fetchJikanCover]) {
            for (const title of titles) {
                try {
                    url = await fetcher(title);
                } catch (error) {
                    console.warn("[AMQ Radio] Cover lookup failed:", error);
                }

                if (url) break;
            }

            if (url) break;
        }

        artworkPending.delete(key);

        if (url) {
            artworkCache.set(key, url);
            saveArtworkCache();
        } else {
            artworkFailed.add(key);
        }

        if (state.currentSong && artworkKey(state.currentSong) === key) {
            updateDashboardMedia();
        }
    }

    function getAnimeArtwork(anime) {
        if (!anime) return null;

        const candidates = [
            anime.image,
            anime.imageUrl,
            anime.cover,
            anime.coverImage,
            anime.poster,
            anime.posterUrl,
            anime.picture,
            anime.pictureUrl,
            anime.images?.cover,
            anime.images?.poster,
            anime.images?.large,
            anime.images?.medium
        ];

        for (const candidate of candidates) {
            if (typeof candidate === "string" && candidate.trim()) {
                return candidate;
            }

            if (candidate && typeof candidate === "object") {
                const url = candidate.url || candidate.src;

                if (typeof url === "string" && url.trim()) {
                    return url;
                }
            }
        }

        // Fallback: any top-level string field that looks like an image URL.
        for (const [key, value] of Object.entries(anime)) {
            if (
                typeof value === "string" &&
                /image|cover|poster|thumb|artwork|picture/i.test(key) &&
                /^(https?:)?\/\//.test(value.trim())
            ) {
                return value.trim();
            }
        }

        return null;
    }

    // ============================================================
    // QUEUE
    // ============================================================

    function addToQueue(song) {
        state.queue.push(song);
        renderQueue();
    }

    function removeFromQueue(index) {
        state.queue.splice(index, 1);

        if (index < state.queueIndex) {
            state.queueIndex--;
        } else if (index === state.queueIndex) {
            state.queueIndex = -1;
        }

        renderQueue();
    }

    function clearQueue() {
        state.queue = [];
        state.queueIndex = -1;
        renderQueue();
    }

    function playQueueIndex(index) {
        if (index < 0 || index >= state.queue.length) return;

        state.queueIndex = index;

        playSong(state.queue[index]);
        renderQueue();
    }

    // ============================================================
    // LIBRARY INTEGRATION
    // ============================================================

    function hasJapaneseCharacters(text) {
        return /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff66-\uff9f]/.test(
            String(text || "")
        );
    }

    function getAnimeNames(anime) {
        const names = Array.isArray(anime.names) ? anime.names : [];

        let english = "";
        let romaji = "";

        // Some AMQ structures expose the names as a plain object.
        if (anime.names && !Array.isArray(anime.names) && typeof anime.names === "object") {
            if (typeof anime.names.english === "string") {
                english = anime.names.english;
            }

            if (typeof anime.names.romaji === "string") {
                romaji = anime.names.romaji;
            }
        }

        if (!english && typeof anime.english === "string") english = anime.english;
        if (!romaji && typeof anime.romaji === "string") romaji = anime.romaji;

        for (const item of names) {
            if (!item || !item.name) continue;

            const language = String(item.language || "").toLowerCase();

            if (
                !english &&
                (
                    language.includes("english") ||
                    language === "en" ||
                    language === "eng"
                )
            ) {
                english = item.name;
            }

            // AMQ uses "JA" for the romanized name. Japanese characters
            // are never accepted as Romaji.
            if (
                !romaji &&
                !hasJapaneseCharacters(item.name) &&
                (
                    language.includes("romaji") ||
                    language.includes("romanji") ||
                    language === "ja" ||
                    language === "jp" ||
                    language === "jpn"
                )
            ) {
                romaji = item.name;
            }
        }

        const latinNames = names
            .map(item => item && item.name)
            .filter(name => name && !hasJapaneseCharacters(name));

        const fallback =
            latinNames[0] ||
            (typeof anime.name === "string" && !hasJapaneseCharacters(anime.name)
                ? anime.name
                : "") ||
            names[0]?.name ||
            "Unknown Anime";

        return {
            english: english || fallback,
            romaji: romaji || english || fallback
        };
    }

    function getAnimeVintage(anime) {
        const seasonNames = ["Winter", "Spring", "Summer", "Fall"];

        let year = "";
        let season = "";

        function readSeason(value) {
            if (value === undefined || value === null || value === "") return "";

            if (typeof value === "number" || /^\d+$/.test(String(value))) {
                return seasonNames[Number(value)] || "";
            }

            const text = String(value).toLowerCase();

            if (text.startsWith("win")) return "Winter";
            if (text.startsWith("spr")) return "Spring";
            if (text.startsWith("sum")) return "Summer";
            if (text.startsWith("fal") || text.startsWith("aut")) return "Fall";

            return "";
        }

        function readYear(value) {
            const match = String(value ?? "").match(/\b(19|20)\d{2}\b/);

            return match ? match[0] : "";
        }

        year = readYear(anime.year);
        season = readSeason(anime.seasonId) || readSeason(anime.season);

        const vintage = anime.vintage;

        if (vintage && typeof vintage === "object") {
            year = year || readYear(vintage.year);
            season = season ||
                readSeason(vintage.seasonId) ||
                readSeason(vintage.season);
        } else if (typeof vintage === "string") {
            year = year || readYear(vintage);
            season = season || readSeason(vintage);
        }

        return { year, season };
    }

    function getAnimeTitle(song) {
        if (!song) return "Unknown Anime";

        if (state.animeTitleLanguage === "romaji") {
            return song.animeRomaji || song.animeEnglish || song.anime;
        }

        return song.animeEnglish || song.anime;
    }

    function rebuildLibrary() {
        try {
            const filter =
                expandLibrary.library.filterApplier.currentFilter;

            if (!filter) {
                console.warn("[AMQ Radio] No library filter available.");
                return;
            }

            if (filter.watchedStatus) {
                filter.watchedStatus.unwatched = !state.watchedOnly;
            }

            expandLibrary.library.filterApplier.applyBaseFilter(filter);

            const entries =
                expandLibrary.library.filterApplier.filteredEntries;

            if (!Array.isArray(entries)) {
                console.warn("[AMQ Radio] Unexpected library entry structure.");
                return;
            }

            const animeEntries = entries
                .map(entry => entry.animeEntry)
                .filter(Boolean);

            const songs = [];

            let linkedSongs = 0;
            let sampleEntry = null;

            const seasonMap = {
                0: "Winter",
                1: "Spring",
                2: "Summer",
                3: "Fall"
            };

            for (const anime of animeEntries) {
                if (!anime || !anime.songs) continue;

                const names = getAnimeNames(anime);

                const vintage = getAnimeVintage(anime);

                const animeYear = vintage.year;
                const animeSeason = vintage.season;
                const artwork = getAnimeArtwork(anime);

                const songLists = [
                    { songs: anime.songs.OP || [], type: "OP" },
                    { songs: anime.songs.ED || [], type: "ED" },
                    { songs: anime.songs.INS || [], type: "Insert" }
                ];

                for (const group of songLists) {
                    for (const entry of group.songs) {
                        if (!entry || entry.uploaded != 1) continue;

                        const details = entry.songEntry;

                        if (!details || !details.artist) continue;

                        const entryLinks = getEntryMediaLinks(entry, details);

                        if (entryLinks.mp3 || entryLinks.video720 || entryLinks.video480) {
                            linkedSongs++;
                        } else if (!sampleEntry) {
                            sampleEntry = { entry, details };
                        }

                        const songNumber = Number(entry.number) || 1;
                        const prefix = group.type === "Insert"
                            ? "INS"
                            : group.type;

                        const song = {
                            annSongId: entry.annSongId,

                            title: details.name || "Unknown Song",
                            artist: details.artist.name || "Unknown Artist",

                            anime: names.english,
                            animeEnglish: names.english,
                            animeRomaji: names.romaji,

                            artwork,

                            type: group.type,
                            songNumber,
                            songType: `${prefix}${songNumber}`,

                            year: animeYear ? String(animeYear) : "",
                            season: animeSeason,

                            mp3Link: null,
                            mp3: entryLinks.mp3,
                            video720: entryLinks.video720,
                            video480: entryLinks.video480
                        };

                        const cached = mediaCache.get(
                            String(song.annSongId)
                        );

                        if (cached) {
                            Object.assign(song, cached);
                        }

                        songs.push(song);
                    }
                }
            }

            if (songs.length && !linkedSongs && sampleEntry) {
                console.log(
                    "[AMQ Radio] No media links found in library entries. " +
                    "Song entry keys:", Object.keys(sampleEntry.entry || {}),
                    "details keys:", Object.keys(sampleEntry.details || {})
                );
            }

          state.songs = songs;

// Recently Added: track additions to the watched library only.
if (state.watchedOnly) {
    const currentSongIds = [
        ...new Set(
            songs
                .filter(song =>
                    typeof song.annSongId === "string" ||
                    typeof song.annSongId === "number"
                )
                .map(song => String(song.annSongId))
        )
    ];

    let newIds = [];

    if (!state.recentlyAddedInitialized) {
        // First run: establish the existing watched library as baseline.
        state.knownSongIds = currentSongIds;
        state.recentlyAdded = [];
        state.recentlyAddedInitialized = true;

    } else {
        const knownIds = new Set(state.knownSongIds);

        newIds = currentSongIds.filter(
            id => !knownIds.has(id)
        );

        if (newIds.length) {
            state.recentlyAdded = [
                ...newIds,
                ...state.recentlyAdded.filter(
                    id => !newIds.includes(id)
                )
            ];
        }

        state.knownSongIds = [
            ...new Set([
                ...state.knownSongIds,
                ...currentSongIds
            ])
        ];
    }

    saveStorage();

    if (newIds.length && state.currentView === "recentlyAdded") {
        renderCurrentView();
    }
}

state.libraryReady = true;

applyFilters();

        } catch (error) {
            console.error("[AMQ Radio] Library rebuild failed:", error);
        }
    }

    // ============================================================
    // FILTERS AND SORTING
    // ============================================================

    function applyFilters() {
    const searchTerms = state.search
        .toLowerCase()
        .trim()
        .split(/\s+/)
        .filter(Boolean);

    let songs = state.songs.filter(song => {
        if (state.type !== "all" && song.type !== state.type) {
            return false;
        }

        if (state.songType !== "all" && song.songType !== state.songType) {
            return false;
        }

        if (state.year !== "all" && String(song.year) !== String(state.year)) {
            return false;
        }

        if (state.season !== "all" && song.season !== state.season) {
            return false;
        }

        if (searchTerms.length > 0) {
            const searchFields = {
                all: [
                    song.title,
                    song.artist,
                    song.animeEnglish,
                    song.animeRomaji,
                    song.songType
                ],
                anime: [
                    song.animeEnglish,
                    song.animeRomaji
                ],
                artist: [
                    song.artist
                ],
                song: [
                    song.title
                ]
            };

            const searchable = (
                searchFields[state.searchScope] || searchFields.all
            ).join(" ").toLowerCase();

            const matchesAllTerms = searchTerms.every(term =>
                searchable.includes(term)
            );

            if (!matchesAllTerms) return false;
        }

        return true;
    });

    const seasonOrder = {
        Winter: 0,
        Spring: 1,
        Summer: 2,
        Fall: 3
    };

    const typeOrder = {
        OP: 0,
        ED: 1,
        Insert: 2
    };

    songs.sort((a, b) => {
        switch (state.sort) {
            case "title":
                return a.title.localeCompare(b.title);

            case "artist":
                return a.artist.localeCompare(b.artist);

            case "year":
                return (Number(a.year) || 0) - (Number(b.year) || 0);

            case "season":
                return (
                    (seasonOrder[a.season] ?? 99) -
                    (seasonOrder[b.season] ?? 99)
                ) || (
                    (Number(a.year) || 0) -
                    (Number(b.year) || 0)
                );

            case "songType":
                return (
                    (typeOrder[a.type] ?? 99) -
                    (typeOrder[b.type] ?? 99)
                ) || (
                    a.songNumber - b.songNumber
                );

            case "anime":
            default:
                return getAnimeTitle(a).localeCompare(getAnimeTitle(b));
        }
    });

    state.filteredSongs = songs;

    renderCurrentView();
    updateStatistics();
}

function getUniqueValues(property) {
    return [...new Set(
        state.songs
            .map(song => song[property])
            .filter(Boolean)
    )].sort((a, b) =>
        String(a).localeCompare(String(b), undefined, {
            numeric: true
        })
    );
}

// ============================================================
// FAVORITES
// ============================================================
    function isFavorite(song) {
        return state.favorites.some(
            id => String(id) === String(song.annSongId)
        );
    }

    function toggleFavorite(song) {
        if (isFavorite(song)) {
            state.favorites = state.favorites.filter(
                id => String(id) !== String(song.annSongId)
            );
        } else {
            state.favorites.push(song.annSongId);
        }

        saveStorage();
        renderCurrentView();
    }

    function getFavoriteSongs() {
        return state.songs.filter(song => isFavorite(song));
    }

    // ============================================================
    // PLAYLIST MANAGEMENT
    // ============================================================

    function createPlaylist(name = null) {
        if (!name) {
            name = prompt("Enter playlist name:");
        }

        if (!name || !name.trim()) return null;

        const cleanName = name.trim();

        const duplicate = state.playlists.some(
            playlist =>
                playlist.name.toLowerCase() === cleanName.toLowerCase()
        );

        if (duplicate) {
            alert("A playlist with that name already exists.");
            return null;
        }

        const playlist = {
            id: Date.now() + Math.floor(Math.random() * 1000),
            name: cleanName,
            songs: []
        };

        state.playlists.push(playlist);

        saveStorage();
        renderPlaylists();

        return playlist;
    }

    function renamePlaylist(id) {
        const playlist = state.playlists.find(item => item.id === id);

        if (!playlist) return;

        const name = prompt("Enter the new playlist name:", playlist.name);

        if (!name || !name.trim()) return;

        const cleanName = name.trim();

        const duplicate = state.playlists.some(
            item =>
                item.id !== id &&
                item.name.toLowerCase() === cleanName.toLowerCase()
        );

        if (duplicate) {
            alert("A playlist with that name already exists.");
            return;
        }

        playlist.name = cleanName;

        saveStorage();
        renderPlaylists();
    }

    function deletePlaylist(id) {
        if (!confirm("Delete this playlist permanently?")) return;

        state.playlists = state.playlists.filter(
            playlist => playlist.id !== id
        );

        saveStorage();
        renderPlaylists();
    }

    function addToPlaylist(song) {
        if (!state.playlists.length) {
            const create = confirm(
                "You don't have any playlists yet.\n\nCreate one now?"
            );

            if (!create) return;

            const playlist = createPlaylist();

            if (playlist) {
                playlist.songs.push(song.annSongId);
                saveStorage();
                renderPlaylists();
            }

            return;
        }

        showPlaylistPicker(song);
    }

    function showPlaylistPicker(song) {
        const overlay = document.createElement("div");
        overlay.id = "amqRadioPlaylistPicker";

        overlay.innerHTML = `
            <div class="amqRadioPickerBox">
                <div class="amqRadioPickerHeader">
                    <span>Add to playlist</span>
                    <button id="amqRadioPickerClose">×</button>
                </div>

                <div class="amqRadioPickerSong">
                    ${escapeHTML(song.title)}
                    <small>${escapeHTML(getAnimeTitle(song))}</small>
                </div>

                <div id="amqRadioPickerOptions"></div>

                <button id="amqRadioPickerCreate"
                        class="amqRadioControl">
                    + Create new playlist
                </button>
            </div>
        `;

        document.body.appendChild(overlay);

        const options = overlay.querySelector("#amqRadioPickerOptions");

        state.playlists.forEach(playlist => {
            const button = document.createElement("button");

            button.className = "amqRadioPickerOption";
            button.textContent = playlist.name;

            button.onclick = () => {
                if (
                    playlist.songs.some(
                        id => String(id) === String(song.annSongId)
                    )
                ) {
                    alert("This song is already in that playlist.");
                    return;
                }

                playlist.songs.push(song.annSongId);

                saveStorage();
                closePlaylistPicker();
                renderPlaylists();
            };

            options.appendChild(button);
        });

        overlay.querySelector("#amqRadioPickerClose").onclick =
            closePlaylistPicker;

        overlay.querySelector("#amqRadioPickerCreate").onclick = () => {
            const playlist = createPlaylist();

            if (!playlist) return;

            playlist.songs.push(song.annSongId);

            saveStorage();
            closePlaylistPicker();
            renderPlaylists();
        };

        overlay.addEventListener("click", event => {
            if (event.target === overlay) {
                closePlaylistPicker();
            }
        });
    }

    function closePlaylistPicker() {
        document.getElementById("amqRadioPlaylistPicker")?.remove();
    }

    function removeFromPlaylist(playlistId, songId) {
        const playlist = state.playlists.find(
            item => item.id === playlistId
        );

        if (!playlist) return;

        playlist.songs = playlist.songs.filter(
            id => String(id) !== String(songId)
        );

        saveStorage();
        renderPlaylists();
    }

    function movePlaylistSong(playlistId, index, direction) {
        const playlist = state.playlists.find(
            item => item.id === playlistId
        );

        if (!playlist) return;

        const newIndex = index + direction;

        if (newIndex < 0 || newIndex >= playlist.songs.length) return;

        const temp = playlist.songs[index];

        playlist.songs[index] = playlist.songs[newIndex];
        playlist.songs[newIndex] = temp;

        saveStorage();
        renderPlaylists();
    }

    function getPlaylistSongs(playlist) {
        return playlist.songs
            .map(id => state.songs.find(
                song => String(song.annSongId) === String(id)
            ))
            .filter(Boolean);
    }

    // ============================================================
    // CLIPBOARD
    // ============================================================

    async function copyToClipboard(text) {
        if (!text) return false;

        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(text);
                return true;
            }
        } catch (error) {
            console.warn("[AMQ Radio] Clipboard API failed:", error);
        }

        try {
            const textarea = document.createElement("textarea");

            textarea.value = text;
            textarea.style.position = "fixed";
            textarea.style.opacity = "0";

            document.body.appendChild(textarea);
            textarea.select();

            const success = document.execCommand("copy");

            textarea.remove();

            return success;
        } catch (error) {
            console.error("[AMQ Radio] Copy failed:", error);
            return false;
        }
    }

    async function copyButtonLink(button) {
        const url = button.dataset.copyUrl;

        if (!url) return;

        const success = await copyToClipboard(url);
        const original = button.textContent;

        button.textContent = success ? "✓" : "✕";

        setTimeout(() => {
            if (button.isConnected) {
                button.textContent = original;
            }
        }, 1200);
    }

    // ============================================================
    // KEYBOARD SHORTCUTS
    // ============================================================

    function installKeyboardShortcuts() {
        document.addEventListener("keydown", event => {
            const app = document.getElementById("amqRadio");

            if (!app || app.style.display === "none") return;

            const target = event.target;

            const typing = target &&
                (
                    target.tagName === "INPUT" ||
                    target.tagName === "TEXTAREA" ||
                    target.tagName === "SELECT" ||
                    target.isContentEditable
                );

            if (
                typing ||
                event.ctrlKey ||
                event.altKey ||
                event.metaKey
            ) {
                return;
            }

            const key = event.key.toLowerCase();

            switch (key) {
                case " ":
                    event.preventDefault();
                    togglePlayback();
                    break;

                case "arrowright":
                    event.preventDefault();
                    playNext();
                    break;

                case "arrowleft":
                    event.preventDefault();
                    playPrevious();
                    break;

                case "arrowup":
                    event.preventDefault();
                    setVolume(getVolume() + 0.05);
                    break;

                case "arrowdown":
                    event.preventDefault();
                    setVolume(getVolume() - 0.05);
                    break;

                case "s":
                    toggleShuffle();
                    break;

                case "r":
                    toggleRepeat();
                    break;

                case "f":
                    if (state.currentSong) {
                        toggleFavorite(state.currentSong);
                    }
                    break;
            }
        });
    }

    function getVolume() {
        return audio.volume;
    }

    function setVolume(value) {
        const volume = Math.max(0, Math.min(1, value));

        audio.volume = volume;
        video.volume = volume;

        document.getElementById("amqRadioVolume").value = volume;
    }

    // ============================================================
    // UI STYLES
    // ============================================================

    function createStyles() {
    const style = document.createElement("style");

    style.textContent = `
            #amqRadioButton {
                position: fixed;
                top: 12px;
                left: 12px;
                z-index: 999999;
                padding: 11px 17px;
                background: #222638;
                color: white;
                border: 1px solid #596080;
                border-radius: 8px;
                cursor: grab;
                touch-action: none;
                user-select: none;
                font-size: 14px;
                font-weight: bold;
                box-shadow: 0 3px 12px #0008;
            }

            #amqRadioButton:hover {
                background: #343c5b;
            }

            #amqRadioButton:active {
                cursor: grabbing;
            }

            #amqRadio {
                position: fixed;
                inset: 3%;
                z-index: 999998;
                display: none;
                flex-direction: column;
                background: #171923;
                color: #eee;
                border: 1px solid #41465c;
                border-radius: 12px;
                box-shadow: 0 10px 50px #000b;
                font-family: Arial, sans-serif;
                overflow: hidden;
            }

            #amqRadio * {
                box-sizing: border-box;
            }

            #amqRadioHeader {
                display: flex;
                align-items: center;
                justify-content: space-between;
                padding: 15px 20px;
                background: #222638;
                border-bottom: 1px solid #41465c;
            }

            #amqRadioHeader h2 {
                margin: 0;
                font-size: 20px;
            }

            #amqRadioClose {
                border: 0;
                background: transparent;
                color: white;
                font-size: 24px;
                cursor: pointer;
            }

            #amqRadioBody {
                display: flex;
                flex: 1;
                min-height: 0;
            }

            #amqRadioSidebar {
                width: 190px;
                flex-shrink: 0;
                padding: 15px 10px;
                background: #202332;
                border-right: 1px solid #41465c;
                overflow-y: auto;
            }

            .amqRadioNav {
                display: block;
                width: 100%;
                padding: 11px;
                margin-bottom: 5px;
                text-align: left;
                background: transparent;
                color: #c9cde0;
                border: 0;
                border-radius: 6px;
                cursor: pointer;
            }

            .amqRadioNav:hover,
            .amqRadioNav.active {
                background: #39405d;
                color: white;
            }

            #amqRadioMain {
                display: flex;
                flex: 1;
                min-width: 0;
                flex-direction: column;
                padding: 15px;
                overflow: hidden;
            }

            #amqRadioNowPlayingTop {
                flex-shrink: 0;
                margin-bottom: 15px;
                padding: 18px 22px;
                background: linear-gradient(120deg, #303956, #242b40);
                border: 1px solid #59658e;
                border-radius: 10px;
                box-shadow: 0 4px 18px #0003;
            }

            #amqRadioNowLabel {
                margin-bottom: 12px;
                color: #aeb9e9;
                font-size: 11px;
                font-weight: bold;
                letter-spacing: 2px;
            }

            #amqRadioMediaDashboard {
                display: flex;
                gap: 22px;
                align-items: center;
            }

            #amqRadioVisual {
                width: 120px;
                height: 150px;
                flex-shrink: 0;
                overflow: hidden;
                display: flex;
                align-items: center;
                justify-content: center;
                background: #171923;
                border: 1px solid #59658e;
                border-radius: 9px;
            }

            #amqRadioArtwork,
            #amqRadioVideo {
                width: 100%;
                height: 100%;
                object-fit: contain;
            }

            #amqRadioArtwork {
                object-fit: cover;
            }

            #amqRadioVisualPlaceholder {
                font-size: 48px;
                color: #8998e5;
            }

            #amqRadioDashboardInfo {
                flex: 1;
                min-width: 0;
            }

            .amqRadioMediaToggle {
                display: flex;
                gap: 7px;
                margin-bottom: 12px;
            }

            .amqRadioMediaToggle button {
                padding: 7px 12px;
                color: #c9d0ec;
                background: #303750;
                border: 1px solid #505b7b;
                border-radius: 6px;
                cursor: pointer;
            }

            .amqRadioMediaToggle button:hover {
                background: #465170;
            }

            .amqRadioMediaToggle button.active {
                background: #6879c1;
                color: white;
            }

            #amqRadioNowTitleTop {
                color: white;
                font-size: 27px;
                font-weight: bold;
                line-height: 1.25;
                overflow-wrap: anywhere;
            }

            #amqRadioNowArtistTop {
                margin-top: 8px;
                color: #d0d5ed;
                font-size: 15px;
            }

            #amqRadioNowAnimeTop {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px 14px;
    margin-top: 5px;
    color: #aab4d6;
    font-size: 13px;
}

.amqRadioNowAnimeText {
    min-width: 0;
}

.amqRadioNowMediaLinks {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-left: 10px;
    font-size: 11px;
}

            #amqRadioVideoStatus {
                margin-top: 9px;
                color: #a7aec9;
                font-size: 12px;
            }

            #amqRadioFilters {
                display: flex;
                flex-wrap: wrap;
                gap: 8px;
                margin-bottom: 12px;
            }

            #amqRadioFilters input,
            #amqRadioFilters select {
                padding: 9px;
                color: white;
                background: #292e40;
                border: 1px solid #505773;
                border-radius: 6px;
            }

            #amqRadioSearch {
                flex: 1;
                min-width: 180px;
            }

            #amqRadioSongList {
                flex: 1;
                min-height: 0;
                overflow-y: auto;
                border: 1px solid #34394c;
                border-radius: 7px;
            }

            .amqRadioSong {
                display: grid;
                grid-template-columns: minmax(0, 1fr) 65px 42px 42px 42px;
                gap: 8px;
                align-items: center;
                padding: 12px;
                border-bottom: 1px solid #34394c;
                cursor: pointer;
            }

            .amqRadioSong:hover {
                background: #2b3044;
            }

            .amqRadioSong.playing {
                background: #384365;
                border-left: 3px solid #91a4ff;
            }

            .amqRadioSongInfo {
                min-width: 0;
            }

            .amqRadioHeadline {
                font-size: 18px;
                font-weight: bold;
                line-height: 1.3;
                overflow-wrap: anywhere;
            }

            #amqRadio[data-display="title"] .amqRadioHeadline {
                color: #ffffff;
            }

            #amqRadio[data-display="anime"] .amqRadioHeadline {
                color: #aebeff;
            }

            #amqRadio[data-display="artist"] .amqRadioHeadline {
                color: #9ce0d1;
            }

            .amqRadioSongDetails {
                display: flex;
                flex-wrap: wrap;
                gap: 5px 12px;
                margin-top: 5px;
                font-size: 12px;
                color: #a7aec9;
            }

            .amqRadioDetailTitle {
                color: #d5d9ec;
            }

            .amqRadioDetailAnime {
                color: #aebeff;
            }

            .amqRadioDetailArtist {
    color: #9ce0d1;
}

.amqRadioArtistLink {
    color: #9ce0d1;
    cursor: pointer;
    text-decoration: underline;
    text-decoration-color: rgba(156, 224, 209, 0.4);
    text-underline-offset: 3px;
    transition: color 0.15s ease;
}

.amqRadioArtistLink:hover {
    color: #c4fff0;
    text-decoration-color: #c4fff0;
}

.amqRadioArtistHeader {
    position: sticky;
    top: 0;
    z-index: 20;

    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;

    margin-bottom: 16px;
    padding: 12px 15px;

    background: #171923;
    border-bottom: 1px solid rgba(156, 224, 209, 0.25);
}

.amqRadioArtistHeader h2 {
    margin: 0;
    color: #9ce0d1;
    font-size: 18px;
    font-weight: 600;
}

.amqRadioArtistHeader span {
    color: #999;
    font-size: 12px;
}

            .amqRadioDetailSeason {
                color: #d4b8ff;
            }

            .amqRadioMediaLinks {
                display: flex;
                flex-wrap: wrap;
                gap: 7px 13px;
                margin-top: 9px;
                font-size: 11px;
            }

            .amqRadioMediaItem {
                display: inline-flex;
                align-items: center;
                gap: 4px;
            }

            .amqRadioMediaLink {
                color: #a9bdff;
                text-decoration: none;
                font-weight: bold;
            }

            .amqRadioMediaLink:hover {
                color: white;
                text-decoration: underline;
            }

            .amqRadioCopyButton {
                padding: 2px 5px;
                color: #d2d8ed;
                background: #353d59;
                border: 1px solid #505b7b;
                border-radius: 4px;
                cursor: pointer;
                font-size: 10px;
            }

            .amqRadioCopyButton:hover {
                background: #596a9b;
            }

            .amqRadioType {
                padding: 6px 5px;
                border-radius: 5px;
                font-size: 11px;
                font-weight: bold;
                text-align: center;
            }

            .amqRadioType.op {
                color: #a9c8ff;
                background: #263d61;
                border: 1px solid #42649b;
            }

            .amqRadioType.ed {
                color: #ffc1d3;
                background: #542b43;
                border: 1px solid #905071;
            }

            .amqRadioType.ins {
                color: #c6b1ff;
                background: #40315e;
                border: 1px solid #70569e;
            }

            .amqRadioSmallButton {
                padding: 7px;
                background: #343b55;
                color: white;
                border: 0;
                border-radius: 5px;
                cursor: pointer;
            }

            .amqRadioSmallButton:hover {
                background: #505d89;
            }

            #amqRadioPlayer {
                display: flex;
                align-items: center;
                gap: 15px;
                padding: 13px 18px;
                background: #222638;
                border-top: 1px solid #41465c;
            }

            #amqRadioCover {
                width: 48px;
                height: 48px;
                flex-shrink: 0;
                display: flex;
                align-items: center;
                justify-content: center;
                background: #39405d;
                border-radius: 8px;
                font-size: 23px;
            }

            #amqRadioNowPlaying {
                width: 220px;
                min-width: 100px;
                overflow: hidden;
            }

            #amqRadioNowTitle {
                font-weight: bold;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }

            #amqRadioNowAnime {
                margin-top: 4px;
                color: #a7aec9;
                font-size: 12px;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }

            #amqRadioControls {
                display: flex;
                align-items: center;
                gap: 8px;
            }

            .amqRadioControl {
                padding: 9px 12px;
                color: white;
                background: #39405d;
                border: 0;
                border-radius: 6px;
                cursor: pointer;
            }

            .amqRadioControl:hover {
                background: #505d89;
            }

            .amqRadioControl.active {
                background: #6879c1;
            }

            #amqRadioTimeline {
                display: flex;
                flex: 1;
                align-items: center;
                gap: 8px;
                min-width: 100px;
                font-size: 11px;
                color: #aeb4ca;
            }

            #amqRadioProgress {
                flex: 1;
                cursor: pointer;
                accent-color: #8998e5;
            }

            #amqRadioVolume {
                width: 85px;
                accent-color: #8998e5;
            }

            #amqRadioStatus {
                padding: 5px 0;
                color: #9299b2;
                font-size: 11px;
            }

            #amqRadioQueue {
                width: 250px;
                flex-shrink: 0;
                display: none;
                padding: 12px;
                background: #202332;
                border-left: 1px solid #41465c;
                overflow-y: auto;
            }

            .amqRadioQueueItem {
                padding: 9px;
                margin-bottom: 5px;
                background: #30364c;
                border-radius: 5px;
                cursor: pointer;
                font-size: 12px;
            }

            .amqRadioQueueItem:hover {
                background: #465170;
            }

            .amqRadioSectionTitle {
                margin: 5px 0 12px;
                color: #b7c1ed;
                font-size: 14px;
            }

            #amqRadioEmpty {
                padding: 35px;
                text-align: center;
                color: #9299b2;
            }

            .amqRadioPlaylistRow {
                padding: 13px;
                border-bottom: 1px solid #34394c;
            }

            .amqRadioPlaylistTitle {
                margin-bottom: 10px;
                font-weight: bold;
                font-size: 16px;
                color: #dce2ff;
            }

            .amqRadioPlaylistActions {
                display: flex;
                flex-wrap: wrap;
                gap: 7px;
                margin-bottom: 12px;
            }

            .amqRadioPlaylistTrack {
                display: flex;
                align-items: center;
                gap: 7px;
                padding: 8px;
                margin-top: 5px;
                background: #292e40;
                border-radius: 5px;
                font-size: 12px;
            }

            .amqRadioPlaylistTrackName {
                flex: 1;
                min-width: 0;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
                cursor: pointer;
            }

            .amqRadioPlaylistTrackName:hover {
                color: #b7c6ff;
            }

            .amqRadioPlaylistTrackButtons {
                display: flex;
                gap: 3px;
            }

            .amqRadioPlaylistTrackButtons button {
                padding: 4px 7px;
            }

            .amqRadioHint {
                margin-top: 10px;
                color: #8992b1;
                font-size: 11px;
            }

            #amqRadioPlaylistPicker {
                position: fixed;
                inset: 0;
                z-index: 1000001;
                display: flex;
                align-items: center;
                justify-content: center;
                background: #000a;
            }

            .amqRadioPickerBox {
                width: min(400px, 90vw);
                max-height: 80vh;
                padding: 18px;
                overflow-y: auto;
                color: white;
                background: #202332;
                border: 1px solid #59658e;
                border-radius: 10px;
                box-shadow: 0 10px 40px #000b;
            }

            .amqRadioPickerHeader {
                display: flex;
                align-items: center;
                justify-content: space-between;
                margin-bottom: 14px;
                font-size: 18px;
                font-weight: bold;
            }

            #amqRadioPickerClose {
                color: white;
                background: transparent;
                border: 0;
                font-size: 24px;
                cursor: pointer;
            }

            .amqRadioPickerSong {
                padding: 10px;
                margin-bottom: 12px;
                background: #30364c;
                border-radius: 6px;
                font-weight: bold;
            }

            .amqRadioPickerSong small {
                display: block;
                margin-top: 5px;
                color: #a7aec9;
                font-weight: normal;
            }

            #amqRadioPickerOptions {
                display: flex;
                flex-direction: column;
                gap: 6px;
                margin-bottom: 12px;
            }

            .amqRadioPickerOption {
                padding: 11px;
                text-align: left;
                color: white;
                background: #30364c;
                border: 1px solid #414b6b;
                border-radius: 6px;
                cursor: pointer;
            }

            .amqRadioPickerOption:hover {
                background: #465170;
            }

            #amqRadioPickerCreate {
                width: 100%;
            }

            #amqRadioTitleCopy {
                margin-top: 9px;
            }

            .amqRadioTitleRow {
                display: flex;
                align-items: center;
                gap: 7px;
                margin-top: 4px;
                font-size: 12px;
            }

            .amqRadioTitleTag {
                flex-shrink: 0;
                color: #8e9bd0;
                font-size: 10px;
                font-weight: bold;
                letter-spacing: 1px;
            }

            .amqRadioTitleText {
                min-width: 0;
                color: #d5d9ec;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }

            .amqRadioCopyButton:disabled {
                opacity: 0.4;
                cursor: default;
            }

            #amqRadioVisualColumn {
                width: 120px;
                flex-shrink: 0;
            }

            #amqRadioVisualColumn .amqRadioMediaToggle {
                margin-bottom: 6px;
            }

            #amqRadioVisualColumn .amqRadioMediaToggle button {
                padding: 5px 11px;
                font-size: 12px;
            }

            #amqRadioNote {
                width: 300px;
                flex-shrink: 0;
                align-self: stretch;
                display: flex;
                flex-direction: column;
                min-height: 0;
            }

            #amqRadioNoteInput {
                display: block;
                width: 100%;
                margin-top: 4px;
                padding: 8px;
                color: white;
                background: #292e40;
                border: 1px solid #505773;
                border-radius: 6px;
                font-family: inherit;
                font-size: 12px;
            }

            #amqRadioNoteInput:disabled {
                opacity: 0.6;
            }

            #amqRadioNoteList {
                flex: 1;
                min-height: 0;
                margin-top: 6px;
                overflow-y: auto;
            }

            .amqRadioNoteLine {
                display: flex;
                align-items: flex-start;
                gap: 6px;
                padding: 3px 5px;
                border-radius: 4px;
                color: #d5d9ec;
                font-size: 12px;
                line-height: 1.35;
                cursor: pointer;
            }

            .amqRadioNoteLine:hover {
                background: #2b3044;
            }

            .amqRadioNoteLine.editing {
                background: #384365;
            }

            .amqRadioNoteText {
                flex: 1;
                min-width: 0;
                overflow-wrap: anywhere;
            }

            .amqRadioNoteDelete {
                flex-shrink: 0;
                padding: 0 5px;
                color: #b9c1dc;
                background: transparent;
                border: 0;
                cursor: pointer;
                font-size: 14px;
                line-height: 1.2;
            }

            .amqRadioNoteDelete:hover {
                color: white;
            }

            @media (max-width: 1100px) {
                #amqRadio {
                    inset: 1%;
                }

                #amqRadioSidebar {
                    width: 140px;
                }

                #amqRadioQueue {
                    width: 180px;
                }

                #amqRadioNowPlaying {
                    width: 130px;
                }

                #amqRadioNote {
                    width: 210px;
                }

                #amqRadioNowTitleTop {
                    font-size: 22px;
                }

                #amqRadioPlayer {
                    gap: 8px;
                }

                #amqRadioVolume {
                    width: 65px;
                }
            }

            @media (max-width: 750px) {
                #amqRadioMediaDashboard {
                    flex-direction: column;
                    align-items: stretch;
                }

                #amqRadioVisual {
                    width: 100%;
                    height: 180px;
                }

                #amqRadioVisualColumn,
                #amqRadioNote {
                    width: 100%;
                }

                #amqRadioSongList {
                    overflow-x: auto;
                }

                .amqRadioSong {
                    min-width: 560px;
                }

                #amqRadioPlayer {
                    flex-wrap: wrap;
                }

                #amqRadioNowPlaying {
                    flex: 1;
                }
            }
        `;

    document.head.appendChild(style);
}

    // ============================================================
    // UI CREATION
    // ============================================================

   function createInterface() {
    const button = document.createElement("button");

    button.id = "amqRadioButton";
    button.textContent = "♫ AMQ Radio";

    document.body.appendChild(button);

    let dragged = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let buttonStartX = 0;
    let buttonStartY = 0;

    // Restore saved position
    const savedPosition = JSON.parse(
        localStorage.getItem("amqRadioButtonPosition_v1") || "null"
    );

if (savedPosition &&
    Number.isFinite(savedPosition.x) &&
    Number.isFinite(savedPosition.y)) {

    const maxX = window.innerWidth - button.offsetWidth;
    const maxY = window.innerHeight - button.offsetHeight;

    button.style.left = `${Math.max(0, Math.min(maxX, savedPosition.x))}px`;
    button.style.top = `${Math.max(0, Math.min(maxY, savedPosition.y))}px`;
}

// Open radio only when clicking, not dragging
button.onclick = () => {
    if (!dragged) {
        openInterface();
    }
    dragged = false;
};

// Start dragging
button.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;

    const rect = button.getBoundingClientRect();

    dragStartX = event.clientX;
    dragStartY = event.clientY;
    buttonStartX = rect.left;
    buttonStartY = rect.top;

    dragged = false;

    button.setPointerCapture(event.pointerId);
});

// Move button
button.addEventListener("pointermove", event => {
    if (!button.hasPointerCapture(event.pointerId)) return;

    const dx = event.clientX - dragStartX;
    const dy = event.clientY - dragStartY;

    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        dragged = true;
    }

    if (!dragged) return;

    const maxX = window.innerWidth - button.offsetWidth;
    const maxY = window.innerHeight - button.offsetHeight;

    const x = Math.max(0, Math.min(maxX, buttonStartX + dx));
    const y = Math.max(0, Math.min(maxY, buttonStartY + dy));

    button.style.left = `${x}px`;
    button.style.top = `${y}px`;
});

// Save position
button.addEventListener("pointerup", () => {
    if (dragged) {
        localStorage.setItem(
            "amqRadioButtonPosition_v1",
            JSON.stringify({
                x: button.offsetLeft,
                y: button.offsetTop
            })
        );
    }
});


        const app = document.createElement("div");

        app.id = "amqRadio";
        app.dataset.display = state.displayField;

        app.innerHTML = `
            <div id="amqRadioHeader">
                <h2>♫ AMQ Radio</h2>
                <button id="amqRadioClose">×</button>
            </div>

            <div id="amqRadioBody">

                <aside id="amqRadioSidebar">

                    <div class="amqRadioSectionTitle">LIBRARY</div>

                    <button class="amqRadioNav active" data-view="library">
                        ♫ All Songs
                    </button>

                    <button class="amqRadioNav" data-view="favorites">
    ♥ Favorites
</button>

<button class="amqRadioNav" data-view="recentlyPlayed">
    ◷ Recently Played
</button>
<button class="amqRadioNav" data-view="recentlyAdded">
    ✦ Recently Added
</button>


                    <button class="amqRadioNav" data-view="playlists">
                        ▤ Playlists
                    </button>

                    <button class="amqRadioNav" data-view="queue">
                        ☷ Queue
                    </button>

                    <div class="amqRadioSectionTitle" style="margin-top:25px">
                        OPTIONS
                    </div>

                    <button class="amqRadioNav" id="amqRadioWatched">
                        ◉ Watched only: OFF
                    </button>

                    <button class="amqRadioNav" id="amqRadioShuffle">
                        ⤨ Shuffle: OFF
                    </button>

                    <button class="amqRadioNav" id="amqRadioRepeat">
                        ↻ Repeat: OFF
                    </button>

                    <button class="amqRadioNav" id="amqRadioRefresh">
                        ⟳ Refresh library
                    </button>

                    <div class="amqRadioHint">
                        SPACE: Play/Pause<br>
                        ← →: Previous/Next<br>
                        ↑ ↓: Volume<br>
                        S: Shuffle · R: Repeat<br>
                        F: Favorite
                    </div>
                </aside>

                <main id="amqRadioMain">

                    <div id="amqRadioNowPlayingTop">

                        <div id="amqRadioNowLabel">NOW PLAYING</div>

                        <div id="amqRadioMediaDashboard">

                            <div id="amqRadioVisualColumn">

                            <div id="amqRadioVisual">

                                <img id="amqRadioArtwork"
                                     alt="Anime artwork"
                                     style="display:none;">

                                <div id="amqRadioVisualPlaceholder">
                                    ♫
                                </div>

                            </div>

                            </div>

                            <div id="amqRadioDashboardInfo">

                                <div id="amqRadioNowTitleTop">
                                    Nothing playing
                                </div>

                                <div id="amqRadioNowArtistTop">
                                    Select a song from the library
                                </div>

                                <div id="amqRadioNowAnimeTop"></div>

                                <div id="amqRadioTitleCopy">

                                    <div class="amqRadioTitleRow">
                                        <span class="amqRadioTitleTag">EN</span>
                                        <span class="amqRadioTitleText"
                                              id="amqRadioTitleEnglish">—</span>
                                        <button class="amqRadioCopyButton"
                                                id="amqRadioCopyEnglish"
                                                title="Copy English title"
                                                disabled>⧉</button>
                                    </div>

                                    <div class="amqRadioTitleRow">
                                        <span class="amqRadioTitleTag">RO</span>
                                        <span class="amqRadioTitleText"
                                              id="amqRadioTitleRomaji">—</span>
                                        <button class="amqRadioCopyButton"
                                                id="amqRadioCopyRomaji"
                                                title="Copy Romaji title"
                                                disabled>⧉</button>
                                    </div>

                                </div>

                                <div id="amqRadioVideoStatus"></div>


                            </div>

                            <div id="amqRadioNote">
                                <div class="amqRadioTitleTag">📝 NOTES</div>

                                <input id="amqRadioNoteInput"
                                       type="text"
                                       autocomplete="off"
                                       disabled
                                       placeholder="Play a song to add a note...">

                                <div id="amqRadioNoteList"></div>
                            </div>

                        </div>
                    </div>

                    <div id="amqRadioFilters">

                      <input id="amqRadioSearch"
       placeholder="Search anime, song or artist...">

<select id="amqRadioSearchScope">
    <option value="all">Search in: All</option>
    <option value="anime">Search in: Anime</option>
    <option value="artist">Search in: Artist</option>
    <option value="song">Search in: Song</option>
</select>


                        <select id="amqRadioType">
                            <option value="all">All categories</option>
                            <option value="OP">Opening</option>
                            <option value="ED">Ending</option>
                            <option value="Insert">Insert</option>
                        </select>

                        <select id="amqRadioSongType">
                            <option value="all">All song numbers</option>
                        </select>

                        <select id="amqRadioYear">
                            <option value="all">All years</option>
                        </select>

                        <select id="amqRadioSeason">
                            <option value="all">All seasons</option>
                            <option value="Winter">Winter</option>
                            <option value="Spring">Spring</option>
                            <option value="Summer">Summer</option>
                            <option value="Fall">Fall</option>
                        </select>

                        <select id="amqRadioSort">
                            <option value="anime">Sort: Anime A–Z</option>
                            <option value="title">Sort: Title A–Z</option>
                            <option value="artist">Sort: Artist A–Z</option>
                            <option value="year">Sort: Year ascending</option>
                            <option value="season">Sort: Season order</option>
                            <option value="songType">Sort: OP → ED → INS</option>
                        </select>

                        <select id="amqRadioDisplay">
                            <option value="title">Headline: Song title</option>
                            <option value="anime">Headline: Anime</option>
                            <option value="artist">Headline: Artist</option>
                        </select>

                        <select id="amqRadioAnimeLanguage"
                                title="Anime title language">
                            <option value="english">Anime: English</option>
                            <option value="romaji">Anime: Romaji</option>
                        </select>

                    </div>

                    <div id="amqRadioStatus">
                        Waiting for AMQ library...
                    </div>

                    <div id="amqRadioSongList"></div>

                </main>

                <aside id="amqRadioQueue">

                    <div class="amqRadioSectionTitle">UP NEXT</div>

                    <button class="amqRadioSmallButton"
                            id="amqRadioClearQueue">
                        Clear queue
                    </button>

                    <div id="amqRadioQueueList"></div>

                </aside>

            </div>

            <div id="amqRadioPlayer">

                <div id="amqRadioCover">♫</div>

                <div id="amqRadioNowPlaying">

                    <div id="amqRadioNowTitle">
                        Nothing playing
                    </div>

                    <div id="amqRadioNowAnime">
                        Select a song from the library
                    </div>

                </div>

                <div id="amqRadioControls">

                    <button class="amqRadioControl"
                            id="amqRadioPrevious">|◀</button>

                    <button class="amqRadioControl"
                            id="amqRadioPlay">▶</button>

                    <button class="amqRadioControl"
                            id="amqRadioNext">▶|</button>

                </div>

                <div id="amqRadioTimeline">

                    <span id="amqRadioCurrentTime">0:00</span>

                    <input type="range"
                           id="amqRadioProgress"
                           min="0"
                           max="1000"
                           value="0">

                    <span id="amqRadioDuration">0:00</span>

                </div>

                <input type="range"
                       id="amqRadioVolume"
                       min="0"
                       max="1"
                       step="0.01"
                       value="0.8">

            </div>
        `;

        document.body.appendChild(app);

        document.getElementById("amqRadioClose").onclick =
            closeInterface;

        document.querySelectorAll(".amqRadioNav[data-view]").forEach(button => {
            button.onclick = () => switchView(button.dataset.view);
        });

       document.getElementById("amqRadioSearch").addEventListener(
    "input",
    event => {
        state.search = event.target.value;
        applyFilters();
    }
);
document.getElementById("amqRadioSearchScope").onchange = event => {
    state.searchScope = event.target.value;
    applyFilters();
};
// Backspace fix
document.getElementById("amqRadioSearch").addEventListener("keydown", event => {
    if (event.key === "Backspace") {
        event.stopPropagation();
    }
});

document.getElementById("amqRadioType").onchange = event => {
    state.type = event.target.value;
    applyFilters();
};

        document.getElementById("amqRadioSongType").onchange = event => {
            state.songType = event.target.value;
            applyFilters();
        };

        document.getElementById("amqRadioYear").onchange = event => {
            state.year = event.target.value;
            applyFilters();
        };

        document.getElementById("amqRadioSeason").onchange = event => {
            state.season = event.target.value;
            applyFilters();
        };

        document.getElementById("amqRadioSort").onchange = event => {
            state.sort = event.target.value;
            applyFilters();
        };

        document.getElementById("amqRadioDisplay").onchange = event => {
            state.displayField = event.target.value;
            app.dataset.display = state.displayField;
            renderCurrentView();
        };

        document.getElementById("amqRadioAnimeLanguage").value =
            state.animeTitleLanguage;

        document.getElementById("amqRadioAnimeLanguage").onchange = event => {
            state.animeTitleLanguage = event.target.value;

            saveStorage();
            applyFilters();
            updateNowPlaying();
            renderQueue();
        };

        document.getElementById("amqRadioWatched").onclick =
            toggleWatched;

        document.getElementById("amqRadioShuffle").onclick =
            toggleShuffle;

        document.getElementById("amqRadioRepeat").onclick =
            toggleRepeat;

        document.getElementById("amqRadioRefresh").onclick =
            rebuildLibrary;

        document.getElementById("amqRadioClearQueue").onclick =
            clearQueue;

        document.getElementById("amqRadioPlay").onclick =
            togglePlayback;

        document.getElementById("amqRadioNext").onclick =
            playNext;

        document.getElementById("amqRadioPrevious").onclick =
            playPrevious;

        document.getElementById("amqRadioVolume").oninput = event => {
            setVolume(Number(event.target.value));
        };

        document.getElementById("amqRadioProgress").oninput = event => {
            const active = getActiveMedia();

            if (active.duration) {
                active.currentTime =
                    (Number(event.target.value) / 1000) * active.duration;
            }
        };

        audio.volume = 0.8;
        video.volume = 0.8;

        // The video element was created but never placed in the page.
        // It belongs in the existing visual area at the top of the dashboard.
        video.style.display = "none";
        document.getElementById("amqRadioVisual").appendChild(video);

        document.getElementById("amqRadioCopyEnglish").onclick = () => {
            copyAnimeTitle("english");
        };

        document.getElementById("amqRadioCopyRomaji").onclick = () => {
            copyAnimeTitle("romaji");
        };

        const noteField = document.getElementById("amqRadioNoteInput");

        noteField.addEventListener("keydown", event => {
            if (event.key === "Enter") {
                event.preventDefault();
                commitSongNoteInput();
            } else if (event.key === "Escape") {
                event.preventDefault();
                cancelSongNoteInput();
            }
        });

        noteField.addEventListener("blur", commitSongNoteInput);

        setMediaMode(state.mediaMode);

const watchedButton = document.getElementById("amqRadioWatched");
watchedButton.textContent =
    `◉ Watched only: ${state.watchedOnly ? "ON" : "OFF"}`;
watchedButton.classList.toggle("active", state.watchedOnly);
}

    // ============================================================
    // INTERFACE ACTIONS
    // ============================================================

    function openInterface() {
        document.getElementById("amqRadio").style.display = "flex";
        renderCurrentView();
    }

    function closeInterface() {
        document.getElementById("amqRadio").style.display = "none";
    }

 function switchView(view) {
    document.querySelectorAll(".amqRadioNav[data-view]").forEach(button => {
        button.classList.toggle(
            "active",
            button.dataset.view === view
        );
    });

    // Clear the old playlist queue when switching to a song collection.
    if (
        view === "library" ||
        view === "favorites" ||
        view === "recentlyPlayed" ||
        view === "recentlyAdded" ||
        view === "artist" ||
        view === "anime" ||
        view === "season"
    ) {
        state.queue = [];
        state.queueIndex = -1;
        state.queueShuffle = false;

        renderQueue();
    }

    const queuePanel = document.getElementById("amqRadioQueue");
    const filters = document.getElementById("amqRadioFilters");

    queuePanel.style.display = view === "queue" ? "block" : "none";

    filters.style.display = ["playlists", "queue"].includes(view)
        ? "none"
        : "flex";

    state.currentView = view;

    renderCurrentView();
}

    function toggleWatched() {
        state.watchedOnly = !state.watchedOnly;

        document.getElementById("amqRadioWatched").textContent =
            `◉ Watched only: ${state.watchedOnly ? "ON" : "OFF"}`;

        rebuildLibrary();
    }

    function toggleShuffle() {
        state.shuffle = !state.shuffle;

        const button = document.getElementById("amqRadioShuffle");

        button.textContent =
            `⤨ Shuffle: ${state.shuffle ? "ON" : "OFF"}`;

        button.classList.toggle("active", state.shuffle);
    }

    function toggleRepeat() {
        state.repeat = !state.repeat;

        const button = document.getElementById("amqRadioRepeat");

        button.textContent =
            `↻ Repeat: ${state.repeat ? "ON" : "OFF"}`;

        button.classList.toggle("active", state.repeat);
    }

    // ============================================================
    // RENDERING
    // ============================================================

function getRecentlyPlayedSongs() {
    const songsById = new Map(
        state.songs.map(song => [
            String(song.annSongId),
            song
        ])
    );

    return state.recentlyPlayed
        .map(id => songsById.get(String(id)))
        .filter(Boolean);
}

function getRecentlyAddedSongs() {
    const songsById = new Map(
        state.songs.map(song => [
            String(song.annSongId),
            song
        ])
    );

    return state.recentlyAdded
        .map(id => songsById.get(String(id)))
        .filter(Boolean);
}

function getArtistSongs(artist) {
    if (!artist) return [];

    const normalizedArtist = String(artist).trim().toLowerCase();

    return state.songs.filter(song =>
        String(song.artist || "").trim().toLowerCase() ===
        normalizedArtist
    );
}

function getAnimeSongs(anime) {
    if (!anime) return [];

    const animeKey = String(
        typeof anime === "object"
            ? anime.english
            : anime
    ).trim().toLowerCase();

    return state.songs.filter(song =>
        String(song.animeEnglish || song.anime || "")
            .trim()
            .toLowerCase() === animeKey
    );
}

function getSeasonSongs(season) {
    if (!season) return [];

    const seasonKey = String(season).trim().toLowerCase();

    return state.songs.filter(song =>
        getSeasonText(song).trim().toLowerCase() === seasonKey
    );
}

function openBrowseView(view, selection) {
    const listViews = [
    "library",
    "favorites",
    "recentlyPlayed",
    "recentlyAdded",
    "artist",
    "anime",
    "season"
];

    if (listViews.includes(state.currentView)) {
        state.browseHistory.push({
            view: state.currentView,
            selectedArtist: state.selectedArtist,
            selectedAnime: state.selectedAnime
                ? { ...state.selectedAnime }
                : null,
            selectedSeason: state.selectedSeason,
            scrollTop: document.getElementById("amqRadioSongList")?.scrollTop || 0
        });
    }

    if (view === "artist") {
        state.selectedArtist = selection;

    } else if (view === "anime") {
        state.selectedAnime = selection;

    } else if (view === "season") {
        state.selectedSeason = selection;
    }

    switchView(view);
}

function openArtistView(artist) {
    if (!artist) return;

    openBrowseView("artist", artist);
}

function openAnimeView(song) {
    if (!song) return;

    openBrowseView("anime", {
        english: song.animeEnglish || song.anime || "Unknown Anime",
        romaji: song.animeRomaji || song.animeEnglish || song.anime || "Unknown Anime"
    });
}

function openSeasonView(song) {
    if (!song) return;

    const season = getSeasonText(song);

    if (!season) return;

    openBrowseView("season", season);
}

function goBack() {
    if (!state.browseHistory.length) return;

    const previous = state.browseHistory.pop();

    state.selectedArtist = previous.selectedArtist;
    state.selectedAnime = previous.selectedAnime;
    state.selectedSeason = previous.selectedSeason;

    switchView(previous.view);

    requestAnimationFrame(() => {
        const list = document.getElementById("amqRadioSongList");

        if (list) {
            list.scrollTop = previous.scrollTop;
        }
    });
}

function renderCurrentView() {
    const view = state.currentView || "library";

    if (view === "library") {
        renderLibrary();

    } else if (view === "favorites") {
        renderSongCollection(
            getFavoriteSongs(),
            "No favorites yet."
        );

    } else if (view === "recentlyPlayed") {
        renderSongCollection(
            getRecentlyPlayedSongs(),
            "No recently played songs yet."
        );

    } else if (view === "recentlyAdded") {
        renderSongCollection(
            getRecentlyAddedSongs(),
            "No recently added songs yet."
        );

    } else if (view === "artist") {
        renderSongCollection(
            getArtistSongs(state.selectedArtist),
            "No songs found for this artist."
        );

    } else if (view === "anime") {
        renderSongCollection(
            getAnimeSongs(state.selectedAnime),
            "No songs found for this anime."
        );

    } else if (view === "season") {
        renderSongCollection(
            getSeasonSongs(state.selectedSeason),
            "No songs found for this season."
        );

    } else if (view === "playlists") {
        renderPlaylists();

    } else if (view === "queue") {
        renderQueue();
    }
}

    function renderLibrary() {
        renderSongCollection(
            state.filteredSongs,
            "No songs found."
        );

        const years = getUniqueValues("year");
        const yearSelect = document.getElementById("amqRadioYear");
        const currentYear = state.year;

        yearSelect.innerHTML =
            '<option value="all">All years</option>' +
            years.map(year =>
                `<option value="${escapeHTML(year)}">${escapeHTML(year)}</option>`
            ).join("");

        yearSelect.value = years.includes(currentYear)
            ? currentYear
            : "all";

        state.year = yearSelect.value;

        const songTypes = getUniqueValues("songType");
        const songTypeSelect =
            document.getElementById("amqRadioSongType");

        const currentSongType = state.songType;

        songTypeSelect.innerHTML =
            '<option value="all">All song numbers</option>' +
            songTypes.map(type =>
                `<option value="${escapeHTML(type)}">${escapeHTML(type)}</option>`
            ).join("");

        songTypeSelect.value = songTypes.includes(currentSongType)
            ? currentSongType
            : "all";

        state.songType = songTypeSelect.value;
    }

    function getHeadline(song) {
        if (state.displayField === "anime") {
            return getAnimeTitle(song);
        }

        if (state.displayField === "artist") {
            return song.artist;
        }

        return song.title;
    }

    function getSeasonText(song) {
        return [song.season, song.year].filter(Boolean).join(" ");
    }

    function getSongTypeClass(song) {
        if (song.type === "OP") return "op";
        if (song.type === "ED") return "ed";
        return "ins";
    }

 function renderSongCollection(songs, emptyMessage) {
    const container =
        document.getElementById("amqRadioSongList");

    if (rowObserver) rowObserver.disconnect();

    let browseHeader = "";

    if (["artist", "anime", "season"].includes(state.currentView)) {
        let heading = "";

        if (state.currentView === "artist") {
            heading = state.selectedArtist || "Unknown Artist";

        } else if (state.currentView === "anime") {
            heading = state.animeTitleLanguage === "romaji"
                ? state.selectedAnime?.romaji
                : state.selectedAnime?.english;

            heading = heading || "Unknown Anime";

        } else if (state.currentView === "season") {
            heading = state.selectedSeason || "Unknown Season";
        }

        browseHeader = `
            <div class="amqRadioArtistHeader">
                <button class="amqRadioSmallButton"
                        data-browse-back
                        title="Go back">← Back</button>

                <h2>${escapeHTML(heading)}</h2>

                <span>${songs.length} songs</span>
            </div>
        `;
    }

    if (!songs.length) {
        container.innerHTML =
            browseHeader +
            `<div id="amqRadioEmpty">${escapeHTML(emptyMessage)}</div>`;

        container.querySelector("[data-browse-back]")?.addEventListener(
            "click",
            goBack
        );

        return;
    }

    container.innerHTML = browseHeader + songs.map(song => {
        const playing = state.currentSong &&
            String(state.currentSong.annSongId) ===
            String(song.annSongId);

        const headline = getHeadline(song);

        let headlineHTML = escapeHTML(headline);

        if (state.displayField === "artist") {
            headlineHTML = `
                <span class="amqRadioArtistLink"
                      data-action="artist">${escapeHTML(headline)}</span>
            `;

        } else if (state.displayField === "anime") {
            headlineHTML = `
                <span class="amqRadioArtistLink"
                      data-action="anime">${escapeHTML(headline)}</span>
            `;
        }

        return `
            <div class="amqRadioSong ${playing ? "playing" : ""}"
                 data-id="${escapeHTML(song.annSongId)}">

                <div class="amqRadioSongInfo">

                    <div class="amqRadioHeadline">
                        ${headlineHTML}
                    </div>

                    <div class="amqRadioSongDetails">

                        ${state.displayField !== "title"
                            ? `<span class="amqRadioDetailTitle">Song: ${escapeHTML(song.title)}</span>`
                            : ""}

                        ${state.displayField !== "anime"
                            ? `<span class="amqRadioDetailAnime">Anime: <span class="amqRadioArtistLink" data-action="anime">${escapeHTML(getAnimeTitle(song))}</span></span>`
                            : ""}

                        ${state.displayField !== "artist"
                            ? `<span class="amqRadioDetailArtist">Artist: <span class="amqRadioArtistLink" data-action="artist">${escapeHTML(song.artist)}</span></span>`
                            : ""}

                        ${getSeasonText(song)
                            ? `<span class="amqRadioDetailSeason">Season: <span class="amqRadioArtistLink" data-action="season">${escapeHTML(getSeasonText(song))}</span></span>`
                            : ""}

                    </div>

                    <div class="amqRadioMediaLinks">
                        ${createMediaLinkHTML(song)}
                    </div>

                </div>

                <div class="amqRadioType ${getSongTypeClass(song)}">
                    ${escapeHTML(song.songType || song.type)}
                </div>

                <button class="amqRadioSmallButton"
                        data-action="favorite"
                        title="Favorite">
                    ${isFavorite(song) ? "♥" : "♡"}
                </button>

                <button class="amqRadioSmallButton"
                        data-action="queue"
                        title="Add to queue">＋</button>

                <button class="amqRadioSmallButton"
                        data-action="playlist"
                        title="Add to playlist">▤</button>

            </div>
        `;
    }).join("");

    container.querySelector("[data-browse-back]")?.addEventListener(
        "click",
        goBack
    );

    container.querySelectorAll(".amqRadioSong").forEach(row => {
        const id = row.dataset.id;

        const song = songs.find(
            item => String(item.annSongId) === id
        );

        if (!song) return;

        row.onclick = event => {
            const target = event.target;

            if (target.closest("a")) return;

            if (target.closest("[data-copy-url]")) {
                copyButtonLink(
                    target.closest("[data-copy-url]")
                );

                return;
            }

            const actionElement = target.closest("[data-action]");
            const action = actionElement?.dataset.action;

            if (action === "artist") {
                openArtistView(song.artist);
                return;
            }

            if (action === "anime") {
                openAnimeView(song);
                return;
            }

            if (action === "season") {
                openSeasonView(song);
                return;
            }

            if (action === "favorite") {
                toggleFavorite(song);
                return;
            }

            if (action === "queue") {
                addToQueue(song);
                return;
            }

            if (action === "playlist") {
                addToPlaylist(song);
                return;
            }

            playSong(song);
        };
    });

    observeSongRowsForMedia(container, songs);
}
    // ============================================================
    // PLAYLIST RENDERING
    // ============================================================

        // ============================================================
// PLAYLIST RENDERING
// ============================================================

function renderPlaylists() {
    const container =
        document.getElementById("amqRadioSongList");

    if (rowObserver) rowObserver.disconnect();

    container.innerHTML = "";

    const toolbar = document.createElement("div");
    toolbar.style.padding = "12px";

    const createButton = document.createElement("button");

    createButton.className = "amqRadioControl";
    createButton.textContent = "+ Create playlist";
    createButton.type = "button";
    createButton.addEventListener("click", () => createPlaylist());

    toolbar.appendChild(createButton);
    container.appendChild(toolbar);

    if (!state.playlists.length) {
        const empty = document.createElement("div");

        empty.id = "amqRadioEmpty";
        empty.textContent = "No playlists created yet.";

        container.appendChild(empty);
        return;
    }

    for (const playlist of state.playlists) {
        const songs = getPlaylistSongs(playlist);

        const row = document.createElement("div");
        row.className = "amqRadioPlaylistRow";

        const title = document.createElement("div");
        title.className = "amqRadioPlaylistTitle";
        title.textContent =
            `${playlist.name} (${songs.length} songs)`;

        const actions = document.createElement("div");
        actions.className = "amqRadioPlaylistActions";

        // Normal playlist playback
        const play = makeButton("▶ Play", () => {
            if (!songs.length) return;

            state.queue = [...songs];
            state.queueShuffle = false;
            state.queueIndex = -1;

            playQueueIndex(0);
            renderQueue();
        });

        play.disabled = songs.length === 0;

        // Shuffle only this playlist
        const shuffle = makeButton("🔀 Shuffle", () => {
            if (!songs.length) return;

            const shuffled = [...songs];

            for (let i = shuffled.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));

                [shuffled[i], shuffled[j]] =
                    [shuffled[j], shuffled[i]];
            }

            state.queue = shuffled;
            state.queueShuffle = true;
            state.queueIndex = -1;

            playQueueIndex(0);
            renderQueue();
        });

        shuffle.disabled = songs.length === 0;

        const rename = makeButton("Rename", () => {
            renamePlaylist(playlist.id);
        });

        const remove = makeButton("Delete", () => {
            deletePlaylist(playlist.id);
        });

        actions.append(play, shuffle, rename, remove);

        row.append(title, actions);

        if (!songs.length) {
            const empty = document.createElement("div");

            empty.className = "amqRadioHint";
            empty.textContent = "This playlist is empty.";

            row.appendChild(empty);
        }

        songs.forEach((song, index) => {
            const track = document.createElement("div");
            track.className = "amqRadioPlaylistTrack";

            const name = document.createElement("div");
            name.className = "amqRadioPlaylistTrackName";

            name.textContent =
                `${song.songType} · ${song.title} — ${getAnimeTitle(song)}`;

            name.title = "Click to play";
            name.onclick = () => playSong(song);

            const buttons = document.createElement("div");
            buttons.className = "amqRadioPlaylistTrackButtons";

            const up = makeButton("↑", () => {
                movePlaylistSong(playlist.id, index, -1);
            });

            up.disabled = index === 0;
            up.title = "Move up";

            const down = makeButton("↓", () => {
                movePlaylistSong(playlist.id, index, 1);
            });

            down.disabled = index === songs.length - 1;
            down.title = "Move down";

            const playTrack = makeButton("▶", () => {
                playSong(song);
            });

            playTrack.title = "Play song";

            const deleteTrack = makeButton("×", () => {
                removeFromPlaylist(playlist.id, song.annSongId);
            });

            deleteTrack.title = "Remove from playlist";

            buttons.append(up, down, playTrack, deleteTrack);

            track.append(name, buttons);
            row.appendChild(track);
        });

        container.appendChild(row);
    }
}

function makeButton(text, callback) {
    const button = document.createElement("button");

    button.className = "amqRadioSmallButton";
    button.type = "button";
    button.textContent = text;
    button.onclick = callback;

    return button;
}
    // ============================================================
    // QUEUE RENDERING
    // ============================================================

    function renderQueue() {
        const container =
            document.getElementById("amqRadioQueueList");

        const panel =
            document.getElementById("amqRadioQueue");

        if (panel.style.display === "none") return;

        container.innerHTML = "";

        if (!state.queue.length) {
            container.innerHTML =
                '<div id="amqRadioEmpty">Your queue is empty.</div>';

            return;
        }

        state.queue.forEach((song, index) => {
            const item = document.createElement("div");

            item.className = "amqRadioQueueItem";

            item.textContent =
                `${index === state.queueIndex ? "▶ " : ""}` +
                `${song.title} — ${getAnimeTitle(song)}`;

            item.onclick = () => playQueueIndex(index);

            const remove = document.createElement("button");

            remove.className = "amqRadioSmallButton";
            remove.textContent = "×";
            remove.style.float = "right";

            remove.onclick = event => {
                event.stopPropagation();
                removeFromQueue(index);
            };

            item.appendChild(remove);
            container.appendChild(item);
        });
    }

    // ============================================================
    // PLAYER UI
    // ============================================================

   function updateNowPlaying() {
    const song = state.currentSong;

    const createBrowseLink = (text, action, callback) => {
        const link = document.createElement("span");

        link.className = "amqRadioArtistLink";
        link.textContent = text;
        link.dataset.action = action;
        link.setAttribute("role", "button");
        link.tabIndex = 0;

        link.addEventListener("click", callback);

        link.addEventListener("keydown", event => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                callback();
            }
        });

        return link;
    };

    const addSeparator = container => {
        container.appendChild(
            document.createTextNode(" · ")
        );
    };

    // Bottom player: song title
    document.getElementById("amqRadioNowTitle").textContent =
        song ? song.title : "Nothing playing";

    // Bottom player: anime and artist
    const bottomInfo =
        document.getElementById("amqRadioNowAnime");

    bottomInfo.replaceChildren();

    if (song) {
        bottomInfo.appendChild(
            createBrowseLink(
                getAnimeTitle(song),
                "anime",
                () => openAnimeView(song)
            )
        );

        addSeparator(bottomInfo);

        bottomInfo.appendChild(
            createBrowseLink(
                song.artist,
                "artist",
                () => openArtistView(song.artist)
            )
        );

    } else {
        bottomInfo.textContent = "Select a song";
    }

    // Top dashboard: headline
    document.getElementById("amqRadioNowTitleTop").textContent =
        song ? getHeadline(song) : "Nothing playing";

    // Top dashboard: song title and artist
    const artistInfo =
        document.getElementById("amqRadioNowArtistTop");

    artistInfo.replaceChildren();

    if (song) {
        artistInfo.appendChild(
            document.createTextNode(`${song.title} · `)
        );

        artistInfo.appendChild(
            createBrowseLink(
                song.artist,
                "artist",
                () => openArtistView(song.artist)
            )
        );

    } else {
        artistInfo.textContent = "Select a song from the library";
    }

    // Top dashboard: anime, song type and season
    const animeInfoTop =
        document.getElementById("amqRadioNowAnimeTop");

    animeInfoTop.replaceChildren();

    if (song) {
        animeInfoTop.appendChild(
            createBrowseLink(
                getAnimeTitle(song),
                "anime",
                () => openAnimeView(song)
            )
        );

        animeInfoTop.appendChild(
            document.createTextNode(` · ${song.songType}`)
        );

        const season = getSeasonText(song);

        if (season) {
            addSeparator(animeInfoTop);

            animeInfoTop.appendChild(
                createBrowseLink(
                    season,
                    "season",
                    () => openSeasonView(song)
                )
            );
        }

        const mediaLinks = document.createElement("span");
        mediaLinks.className = "amqRadioNowMediaLinks";
        mediaLinks.innerHTML = createMediaLinkHTML(song, true);

        if (mediaLinks.childElementCount) {
            animeInfoTop.appendChild(mediaLinks);
        }
    }

    updateDashboardTitles();
    updateSongNote();
    updateDashboardMedia();
    updatePlayerButtons();
}

    function updatePlayerButtons() {
        const button = document.getElementById("amqRadioPlay");

        if (!button) return;

        const active = getActiveMedia();

        button.textContent = active.paused ? "▶" : "Ⅱ";
    }

    function updateProgress() {
        const progress =
            document.getElementById("amqRadioProgress");

        if (!progress) return;

        const active = getActiveMedia();

        const current = active.currentTime || 0;
        const duration = active.duration || 0;

        progress.value = duration
            ? Math.round((current / duration) * 1000)
            : 0;

        document.getElementById("amqRadioCurrentTime").textContent =
            formatTime(current);

        document.getElementById("amqRadioDuration").textContent =
            formatTime(duration);
    }

    function formatTime(seconds) {
        if (!Number.isFinite(seconds)) return "0:00";

        const minutes = Math.floor(seconds / 60);
        const remaining = Math.floor(seconds % 60);

        return `${minutes}:${String(remaining).padStart(2, "0")}`;
    }

    function updateStatistics() {
        document.getElementById("amqRadioStatus").textContent =
            `${state.filteredSongs.length.toLocaleString()} songs shown · ` +
            `${state.songs.length.toLocaleString()} songs in library`;
    }

    function updateSongRows() {
        document.querySelectorAll(".amqRadioSong").forEach(row => {
            row.classList.toggle(
                "playing",
                state.currentSong &&
                row.dataset.id === String(state.currentSong.annSongId)
            );
        });
    }

    // ============================================================
    // ANIME TITLE COPY BUTTONS
    // ============================================================

    function updateDashboardTitles() {
        const song = state.currentSong;

        const english = song ? song.animeEnglish || "" : "";
        const romaji = song ? song.animeRomaji || "" : "";

        document.getElementById("amqRadioTitleEnglish").textContent =
            english || "—";

        document.getElementById("amqRadioTitleRomaji").textContent =
            romaji || "—";

        document.getElementById("amqRadioTitleEnglish").title = english;
        document.getElementById("amqRadioTitleRomaji").title = romaji;

        document.getElementById("amqRadioCopyEnglish").disabled = !english;
        document.getElementById("amqRadioCopyRomaji").disabled = !romaji;
    }

    async function copyAnimeTitle(language) {
        const song = state.currentSong;

        if (!song) return;

        const text = language === "romaji"
            ? song.animeRomaji
            : song.animeEnglish;

        const button = document.getElementById(
            language === "romaji"
                ? "amqRadioCopyRomaji"
                : "amqRadioCopyEnglish"
        );

        const success = await copyToClipboard(text);
        const original = "⧉";

        button.textContent = success ? "✓" : "✕";

        setTimeout(() => {
            if (button.isConnected) {
                button.textContent = original;
            }
        }, 1200);
    }

    // ============================================================
    // SONG NOTES
    // ============================================================

    let noteEditIndex = -1;

    function getSongNote(annSongId) {
        if (annSongId === undefined || annSongId === null) return "";

        return state.songNotes[String(annSongId)] || "";
    }

    function getNoteLines(annSongId) {
        return getSongNote(annSongId)
            .split("\n")
            .filter(line => line.trim());
    }

    function saveSongNote(annSongId, text) {
        if (annSongId === undefined || annSongId === null) return;

        const id = String(annSongId);

        if (text && text.trim()) {
            state.songNotes[id] = text;
        } else {
            delete state.songNotes[id];
        }

        saveStorage();
    }

    function saveSongNoteLines(annSongId, lines) {
        saveSongNote(annSongId, lines.join("\n"));
    }

    function renderSongNotes() {
        const list = document.getElementById("amqRadioNoteList");
        const field = document.getElementById("amqRadioNoteInput");

        if (!list || !field) return;

        list.innerHTML = "";

        const id = field.dataset.songId;

        if (!id) return;

        getNoteLines(id).forEach((line, index) => {
            const row = document.createElement("div");

            row.className = "amqRadioNoteLine" +
                (index === noteEditIndex ? " editing" : "");

            row.title = "Click to edit";

            // Keep the cursor in the input while clicking a line.
            row.onmousedown = event => event.preventDefault();
            row.onclick = () => startEditingNoteLine(index);

            const text = document.createElement("span");

            text.className = "amqRadioNoteText";
            text.textContent = "- " + line;

            const remove = document.createElement("button");

            remove.className = "amqRadioNoteDelete";
            remove.type = "button";
            remove.textContent = "×";
            remove.title = "Delete note";

            remove.onclick = event => {
                event.stopPropagation();
                deleteSongNoteLine(index);
            };

            row.append(text, remove);
            list.appendChild(row);
        });
    }

    // Saves what is typed in the box (new line, or the line being edited).
    // The song id comes from the field, never from state.currentSong, so a
    // note can't end up under a different song than it was typed for.
    function commitSongNoteInput() {
        const field = document.getElementById("amqRadioNoteInput");

        if (!field || !field.dataset.songId) return;

        const id = field.dataset.songId;
        const text = field.value.trim();
        const lines = getNoteLines(id);

        let changed = false;

        if (noteEditIndex >= 0 && noteEditIndex < lines.length) {
            if (text) {
                if (lines[noteEditIndex] !== text) {
                    lines[noteEditIndex] = text;
                    changed = true;
                }
            } else {
                lines.splice(noteEditIndex, 1);
                changed = true;
            }
        } else if (text) {
            lines.push(text);
            changed = true;
        }

        noteEditIndex = -1;
        field.value = "";

        if (changed) saveSongNoteLines(id, lines);

        renderSongNotes();
    }

    function cancelSongNoteInput() {
        const field = document.getElementById("amqRadioNoteInput");

        noteEditIndex = -1;

        if (field) field.value = "";

        renderSongNotes();
    }

    function startEditingNoteLine(index) {
        const field = document.getElementById("amqRadioNoteInput");

        if (!field || !field.dataset.songId) return;

        // Text that is typed but not saved yet goes into the list first.
        commitSongNoteInput();

        const lines = getNoteLines(field.dataset.songId);

        if (index < 0 || index >= lines.length) return;

        noteEditIndex = index;
        field.value = lines[index];
        field.focus();

        renderSongNotes();
    }

    function deleteSongNoteLine(index) {
        const field = document.getElementById("amqRadioNoteInput");

        if (!field || !field.dataset.songId) return;

        const id = field.dataset.songId;
        const lines = getNoteLines(id);

        if (index < 0 || index >= lines.length) return;

        lines.splice(index, 1);

        if (noteEditIndex === index) {
            noteEditIndex = -1;
            field.value = "";
        } else if (noteEditIndex > index) {
            noteEditIndex--;
        }

        saveSongNoteLines(id, lines);
        renderSongNotes();
    }

    function updateSongNote() {
        const field = document.getElementById("amqRadioNoteInput");

        if (!field) return;

        // Save anything typed for the previous song before switching.
        commitSongNoteInput();

        noteEditIndex = -1;

        const song = state.currentSong;

        if (!song || song.annSongId === undefined || song.annSongId === null) {
            field.dataset.songId = "";
            field.value = "";
            field.disabled = true;
            field.placeholder = "Play a song to add a note...";
        } else {
            field.dataset.songId = String(song.annSongId);
            field.value = "";
            field.disabled = false;
            field.placeholder = "Add a note and press Enter...";
        }

        renderSongNotes();
    }

    // ============================================================
    // UTILITIES
    // ============================================================

    function escapeHTML(value) {
        return String(value ?? "").replace(/[&<>"']/g, character => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#039;"
        })[character]);
    }

    // ============================================================
    // START
    // ============================================================

    initialize();

})();