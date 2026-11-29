// A tiny Stremio-style addon for the walk: made-up movies with posters and two
// streams each, so the app's screens are not empty, and one made-up series. The
// rows hold 24 titles and the series' season 12 episodes, more than the TV shows
// at once, so the walks can test sideways scrolling. Test only, no real titles,
// nothing leaves 127.0.0.1. The stream URLs point back here and answer an empty
// video/mp4 (the app probes them first); the harness AVPlay stub never plays
// them, it only records the calls.
// Usage: node fixture-addon.mjs [port]   (port 0 or none = any free port)
// Prints "fixture addon http://127.0.0.1:<port>/manifest.json" once it listens.
import { createServer } from 'node:http';
import { crc32, deflateSync } from 'node:zlib';

const ID_PREFIX = 'aiosfx';

const MOVIES = [
  { n: 1, name: 'Fixture One', year: 2001, color: [200, 60, 60] },
  { n: 2, name: 'Fixture Two', year: 2002, color: [60, 160, 80] },
  { n: 3, name: 'Fixture Three', year: 2003, color: [60, 90, 200] },
  { n: 4, name: 'Fixture Four', year: 2004, color: [210, 160, 40] },
  { n: 5, name: 'Fixture Five', year: 2005, color: [150, 70, 190] },
  { n: 6, name: 'Fixture Six', year: 2006, color: [40, 170, 180] },
  ...extraMovies(7, 24),
];

/** Movies `from`..`to`, each a different colour, so a row is long enough to scroll. */
function extraMovies(from, to) {
  const movies = [];
  for (let n = from; n <= to; n++) {
    const shade = (n * 37) % 180;
    movies.push({
      n,
      name: `Fixture Movie ${n}`,
      year: 2000 + n,
      color: [60 + shade, 220 - shade, 90 + ((n * 53) % 140)],
    });
  }
  return movies;
}

const SERIES_ID = `${ID_PREFIX}-show:1`;
const SERIES_NAME = 'Fixture Series';
const EPISODES = 12;
const SERIES_COLOR = [90, 120, 170];

function episodeId(episode) {
  return `${SERIES_ID}:1:${episode}`;
}

function movieId(movie) {
  return `${ID_PREFIX}:${movie.n}`;
}

function manifest() {
  return {
    id: 'org.aiostreams.legacy.fixture',
    version: '1.0.0',
    name: 'Walk Fixture',
    description: 'Made-up titles for the legacy TV walk test.',
    resources: ['catalog', 'meta', 'stream'],
    types: ['movie', 'series'],
    idPrefixes: [ID_PREFIX],
    catalogs: [
      { type: 'movie', id: 'fixture-movies', name: 'Fixture Movies' },
      { type: 'movie', id: 'fixture-picks', name: 'Fixture Picks' },
      { type: 'series', id: 'fixture-series', name: 'Fixture Shows' },
      // More rows than fit on screen, so moving down them scrolls the page.
      { type: 'movie', id: 'fixture-odd', name: 'Fixture Odd Ones' },
      { type: 'movie', id: 'fixture-even', name: 'Fixture Even Ones' },
      { type: 'movie', id: 'fixture-mixed', name: 'Fixture Mixed' },
    ],
  };
}

function metaPreview(base, movie) {
  return {
    id: movieId(movie),
    type: 'movie',
    name: movie.name,
    year: movie.year,
    releaseInfo: String(movie.year),
    poster: `${base}/poster/${movie.n}.png`,
    background: `${base}/background/${movie.n}.png`,
    description: `${movie.name} is a made-up title used to test the TV app.`,
    genres: ['Test'],
    runtime: '90 min',
  };
}

function seriesPreview(base) {
  return {
    id: SERIES_ID,
    type: 'series',
    name: SERIES_NAME,
    year: 2020,
    releaseInfo: '2020-',
    poster: `${base}/poster/series.png`,
    background: `${base}/background/series.png`,
    description: `${SERIES_NAME} is a made-up show used to test the TV app.`,
    genres: ['Test'],
  };
}

/** One season of EPISODES episodes, all aired (a week apart, in 2020). */
function seriesMeta(base) {
  const videos = [];
  for (let episode = 1; episode <= EPISODES; episode++) {
    const day = new Date(Date.UTC(2020, 0, 1 + 7 * (episode - 1)));
    videos.push({
      id: episodeId(episode),
      title: `Fixture Episode ${episode}`,
      season: 1,
      episode,
      released: day.toISOString(),
      thumbnail: `${base}/thumb/${episode}.png`,
      overview: `Episode ${episode} of a made-up show.`,
    });
  }
  return { ...seriesPreview(base), videos };
}

function episodeStreams(base, id) {
  const match = id.match(/:1:(\d+)$/);
  const episode = match ? Number(match[1]) : 0;
  if (id !== episodeId(episode)) return [];
  return [
    {
      name: 'Fixture\n1080p',
      title: `${SERIES_NAME} S01E${String(episode).padStart(2, '0')} 1080p WEB-DL\n1.2 GB`,
      url: `${base}/video/series-${episode}-1080p.mp4`,
      behaviorHints: {
        filename: `Fixture.Series.S01E${String(episode).padStart(2, '0')}.1080p.WEB-DL.mp4`,
        videoSize: 1288490188,
      },
    },
  ];
}

function streams(base, movie) {
  return [
    {
      name: 'Fixture\n1080p',
      title: `${movie.name} (${movie.year}) 1080p WEB-DL\n1.5 GB`,
      url: `${base}/video/${movie.n}-1080p.mp4`,
      behaviorHints: { filename: `Fixture.${movie.n}.${movie.year}.1080p.WEB-DL.mp4`, videoSize: 1610612736 },
    },
    {
      name: 'Fixture\n720p',
      title: `${movie.name} (${movie.year}) 720p WEB-DL\n800 MB`,
      url: `${base}/video/${movie.n}-720p.mp4`,
      behaviorHints: { filename: `Fixture.${movie.n}.${movie.year}.720p.WEB-DL.mp4`, videoSize: 838860800 },
    },
  ];
}

/** A solid-colour PNG (8-bit RGB). */
function solidPng(width, height, [r, g, b]) {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set([r, g, b], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function sendJson(res, body) {
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function sendPng(res, png) {
  res.writeHead(200, { 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': '*' });
  res.end(png);
}

function sendStatus(res, status) {
  res.writeHead(status, { 'Content-Type': 'text/plain' });
  res.end(String(status));
}

/** The extra rows' titles: odd, even, or every third title first. */
function moreRow(path) {
  if (path.startsWith('/catalog/movie/fixture-odd'))
    return MOVIES.filter((movie) => movie.n % 2 === 1);
  if (path.startsWith('/catalog/movie/fixture-even'))
    return MOVIES.filter((movie) => movie.n % 2 === 0);
  if (path.startsWith('/catalog/movie/fixture-mixed'))
    return MOVIES.slice().sort((a, b) => (a.n % 3) - (b.n % 3) || a.n - b.n);
  return null;
}

function movieFromId(id) {
  return MOVIES.find((movie) => movieId(movie) === id) ?? null;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD',
  'Access-Control-Allow-Headers': '*',
};

function handle(base, req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS);
    return res.end();
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendStatus(res, 405);
  const path = decodeURIComponent(new URL(req.url, base).pathname);
  if (path === '/manifest.json') return sendJson(res, manifest());
  if (path.startsWith('/catalog/movie/fixture-movies'))
    return sendJson(res, { metas: MOVIES.map((movie) => metaPreview(base, movie)) });
  if (path.startsWith('/catalog/movie/fixture-picks')) {
    const picks = MOVIES.slice().reverse();
    return sendJson(res, { metas: picks.map((movie) => metaPreview(base, movie)) });
  }
  const more = moreRow(path);
  if (more) return sendJson(res, { metas: more.map((movie) => metaPreview(base, movie)) });
  if (path.startsWith('/catalog/series/fixture-series'))
    return sendJson(res, { metas: [seriesPreview(base)] });
  if (path === `/meta/series/${SERIES_ID}.json`)
    return sendJson(res, { meta: seriesMeta(base) });
  const episodeStream = path.match(/^\/stream\/series\/([^/]+)\.json$/);
  if (episodeStream) return sendJson(res, { streams: episodeStreams(base, episodeStream[1]) });

  const meta = path.match(/^\/meta\/movie\/([^/]+)\.json$/);
  if (meta) {
    const movie = movieFromId(meta[1]);
    return sendJson(res, { meta: movie ? metaPreview(base, movie) : null });
  }
  const stream = path.match(/^\/stream\/movie\/([^/]+)\.json$/);
  if (stream) {
    const movie = movieFromId(stream[1]);
    return sendJson(res, { streams: movie ? streams(base, movie) : [] });
  }
  const seriesImage = path.match(/^\/(poster|background)\/series\.png$/);
  if (seriesImage) {
    const [width, height] = seriesImage[1] === 'poster' ? [300, 450] : [640, 360];
    return sendPng(res, solidPng(width, height, SERIES_COLOR));
  }
  const thumb = path.match(/^\/thumb\/(\d+)\.png$/);
  if (thumb) {
    const episode = Number(thumb[1]);
    if (episode < 1 || episode > EPISODES) return sendStatus(res, 404);
    const shade = (episode * 19) % 160;
    return sendPng(res, solidPng(320, 180, [70 + shade, 100, 230 - shade]));
  }
  const image = path.match(/^\/(poster|background)\/(\d+)\.png$/);
  if (image) {
    const movie = MOVIES.find((m) => m.n === Number(image[2]));
    if (!movie) return sendStatus(res, 404);
    const [width, height] = image[1] === 'poster' ? [300, 450] : [640, 360];
    res.writeHead(200, { 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': '*' });
    return res.end(solidPng(width, height, movie.color));
  }
  if (/^\/video\/(\d+|series-\d+)-(1080p|720p)\.mp4$/.test(path)) {
    res.writeHead(200, { ...CORS, 'Content-Type': 'video/mp4', 'Content-Length': 0 });
    return res.end();
  }
  return sendStatus(res, 404);
}

function main() {
  const port = Number(process.argv[2] || 0);
  const server = createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    handle(base, req, res);
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`fixture addon http://127.0.0.1:${server.address().port}/manifest.json`);
  });
}

main();
