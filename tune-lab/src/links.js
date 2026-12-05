// Turns a pasted link into something the player can play: a direct audio
// URL, or an embeddable player for sites that only stream through their own
// player. No DOM, so it runs under `node --test`.
(function (exports) {
  'use strict';

  const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
  const YT_ID = /^[\w-]{11}$/;

  function fail(error) {
    return { ok: false, error };
  }

  function titleFromPath(pathname) {
    const last = pathname.split('/').filter(Boolean).pop() || '';
    let name = last;
    try {
      name = decodeURIComponent(last);
    } catch (err) {
      // keep the raw segment
    }
    name = name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_]+/g, ' ').trim();
    return name;
  }

  // "1h2m3s", "90s" or "90" -> seconds.
  function parseStart(value) {
    if (!value) return 0;
    if (/^\d+$/.test(value)) return Number(value);
    const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
    if (!m) return 0;
    return (Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0);
  }

  function suno(url, host) {
    const id = (UUID.exec(url.pathname) || UUID.exec(url.search) || [])[0];
    if (id) {
      const lower = id.toLowerCase();
      return {
        ok: true,
        kind: 'suno',
        id: lower,
        url: 'https://suno.com/song/' + lower,
        playUrl: 'https://cdn1.suno.ai/' + lower + '.mp3',
        cover: 'https://cdn2.suno.ai/image_' + lower + '.jpeg',
        title: 'Suno song',
        source: 'Suno',
      };
    }
    if (/^\/s\//.test(url.pathname) || host === 'suno.gg') {
      return fail('Short Suno links can\'t be opened from here. Open the link in your browser, then copy the full address (it looks like suno.com/song/…) and paste that. Or download the song from Suno and upload the file.');
    }
    return fail('That Suno link doesn\'t point to a song. Open the song on Suno and copy its address (suno.com/song/…).');
  }

  function youtube(url, host) {
    let id = '';
    const parts = url.pathname.split('/').filter(Boolean);
    if (host === 'youtu.be') id = parts[0] || '';
    else if (url.searchParams.get('v')) id = url.searchParams.get('v');
    else if (['shorts', 'embed', 'live', 'v'].includes(parts[0])) id = parts[1] || '';
    if (!YT_ID.test(id)) return fail('That YouTube link doesn\'t point to a video.');
    const start = parseStart(url.searchParams.get('t') || url.searchParams.get('start'));
    return {
      ok: true,
      kind: 'youtube',
      id,
      url: 'https://www.youtube.com/watch?v=' + id + (start ? '&t=' + start + 's' : ''),
      embedUrl: 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0&playsinline=1' + (start ? '&start=' + start : ''),
      cover: 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg',
      title: 'YouTube video',
      source: 'YouTube',
    };
  }

  function soundcloud(url, host) {
    const parts = url.pathname.split('/').filter(Boolean);
    if (!parts.length) return fail('That SoundCloud link doesn\'t point to a track or playlist.');
    const clean = 'https://' + (host === 'on.soundcloud.com' ? host : 'soundcloud.com') + url.pathname;
    let title = 'SoundCloud track';
    if (host !== 'on.soundcloud.com' && parts.length >= 2) {
      const words = (s) => decodeURIComponent(s).replace(/-/g, ' ');
      title = words(parts[parts.length - 1]) + ' (' + words(parts[0]) + ')';
    }
    return {
      ok: true,
      kind: 'soundcloud',
      url: clean,
      embedUrl: 'https://w.soundcloud.com/player/?url=' + encodeURIComponent(clean) + '&auto_play=true&visual=true&hide_related=true&show_comments=false',
      title,
      source: 'SoundCloud',
    };
  }

  function direct(url, playUrl, title, source) {
    return {
      ok: true,
      kind: 'audio',
      url: url.href,
      playUrl,
      title: title || url.hostname.replace(/^www\./, ''),
      source,
    };
  }

  function parseLink(input) {
    let text = String(input == null ? '' : input).trim();
    if (!text) return fail('Paste a link first.');
    if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) {
      if (/^[\w-]+(\.[\w-]+)+(\/|$|\?)/.test(text)) text = 'https://' + text;
      else return fail('That doesn\'t look like a link. Links start with https://');
    }
    let url;
    try {
      url = new URL(text);
    } catch (err) {
      return fail('That doesn\'t look like a link. Links start with https://');
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return fail('Only web links (https://…) can be added.');
    }
    const host = url.hostname.toLowerCase().replace(/^(www|m)\./, '');

    if (/(^|\.)suno\.(com|ai)$/.test(host) || host === 'suno.gg') return suno(url, host);
    if (host === 'youtu.be' || /(^|\.)youtube(-nocookie)?\.com$/.test(host)) return youtube(url, host);
    if (/(^|\.)soundcloud\.com$/.test(host)) return soundcloud(url, host);

    if (/(^|\.)spotify\.com$/.test(host) || host === 'spotify.link' || host === 'music.apple.com' || /(^|\.)tidal\.com$/.test(host)) {
      return fail('Songs on that site only play inside its own app. If it\'s your song, download the audio file and upload it here.');
    }

    if (host === 'dropbox.com' || host === 'dl.dropboxusercontent.com') {
      const play = new URL(url.href);
      play.searchParams.delete('dl');
      play.searchParams.set('raw', '1');
      return direct(url, play.href, titleFromPath(url.pathname), 'Dropbox');
    }

    if (host === 'drive.google.com') {
      const m = /\/file\/d\/([\w-]+)/.exec(url.pathname);
      const id = m ? m[1] : url.searchParams.get('id');
      if (!id) return fail('That Google Drive link doesn\'t point to a file. Use the file\'s "Share" link.');
      return direct(url, 'https://drive.google.com/uc?export=download&id=' + encodeURIComponent(id), 'Google Drive file', 'Google Drive');
    }

    return direct(url, url.href, titleFromPath(url.pathname), url.hostname.replace(/^www\./, ''));
  }

  // Splits pasted text that may hold several links.
  function splitLinks(text) {
    return String(text == null ? '' : text).split(/\s+/).filter(Boolean);
  }

  Object.assign(exports, { parseLink, splitLinks, titleFromPath, parseStart });
})(typeof module !== 'undefined' ? module.exports : ((window.TuneLab = window.TuneLab || {}).links = {}));
