// Reelix Pro - saves recordings that were cut off by a crash, power cut or forced shutdown.
// While recording, the video is written in pieces (seg_###.mkv) with the sound next to it in the recording's
// temp folder (reelix_rec_*). If Reelix doesn't finish normally, those pieces stay behind: on the next start
// they are found and the user can save them as a normal video.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const engine = require('./engine');

const okSize = (f, min) => { try { return fs.statSync(f).size > min; } catch (_) { return false; } };

/** interrupted recordings that are not the one running now */
function scan(activeDirs = []) {
  const tmp = os.tmpdir(), out = [];
  let names = []; try { names = fs.readdirSync(tmp).filter((n) => n.startsWith('reelix_rec_')); } catch (_) { return out; }
  for (const n of names) {
    const dir = path.join(tmp, n);
    if (activeDirs.some((d) => d && path.resolve(d).toLowerCase() === dir.toLowerCase())) continue;
    let files = []; try { files = fs.readdirSync(dir); } catch (_) { continue; }
    const segs = files.filter((f) => /^seg_\d+\.mkv$/.test(f)).sort().map((f) => path.join(dir, f)).filter((f) => okSize(f, 20 * 1024));
    if (!segs.length) continue;   // (instant replay buffers use rb_*.ts and are never "recordings")
    let size = 0, when = 0;
    for (const f of files) { try { const st = fs.statSync(path.join(dir, f)); size += st.size; when = Math.max(when, st.mtimeMs); } catch (_) {} }
    out.push({ id: n, dir, segs: segs.length, size, when });
  }
  return out.sort((a, b) => b.when - a.when);
}

/** joins the pieces (and the sound, when it was saved) into one video in the videos folder */
async function save(id, settings, outDir, onProgress) {
  const dir = path.join(os.tmpdir(), path.basename(String(id)));
  if (!path.basename(dir).startsWith('reelix_rec_') || !fs.existsSync(dir)) throw new Error('This recording is no longer there.');
  const files = fs.readdirSync(dir);
  const segs = files.filter((f) => /^seg_\d+\.mkv$/.test(f)).sort().map((f) => path.join(dir, f)).filter((f) => okSize(f, 20 * 1024));
  if (!segs.length) throw new Error('No video was saved before the recording was interrupted.');
  // sound of the first part (sys_1 / mic_1 …): written live, so it covers the same time as the video
  const first = (re) => files.filter((f) => re.test(f)).sort((a, b) => parseInt(a.match(/_(\d+)\./)[1], 10) - parseInt(b.match(/_(\d+)\./)[1], 10)).map((f) => path.join(dir, f)).find((f) => okSize(f, 4096));
  const sys = first(/^sys_\d+\.(webm|wav)$/), mic = first(/^mic_\d+\.(webm|wav)$/);
  const list = path.join(dir, 'recover_list.txt');
  fs.writeFileSync(list, segs.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
  fs.mkdirSync(outDir, { recursive: true });
  const ext = (settings.video && settings.video.container) || 'mp4';
  const stamp = new Date(fs.statSync(segs[0]).mtimeMs).toISOString().slice(0, 16).replace('T', ' ').replace(':', '-');
  const out = engine.uniquePath(outDir, `Recovered recording ${stamp}`, ext);
  const tail = ext === 'mkv' ? [] : ['-movflags', '+faststart'];
  const tryRun = async (withAudio) => {
    const args = ['-hide_banner', '-loglevel', 'error', '-y', '-fflags', '+genpts+discardcorrupt', '-err_detect', 'ignore_err', '-f', 'concat', '-safe', '0', '-i', list];
    const maps = ['-map', '0:v'];
    if (withAudio && sys) args.push('-i', sys);
    if (withAudio && mic) args.push('-i', mic);
    if (withAudio && sys && mic) { args.push('-filter_complex', '[1:a][2:a]amix=inputs=2:normalize=0:dropout_transition=0[a]'); maps.push('-map', '[a]'); }
    else if (withAudio && (sys || mic)) maps.push('-map', '1:a');
    args.push(...maps, '-c:v', 'copy');
    if (withAudio && (sys || mic)) args.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
    args.push(...tail, out);
    return engine.run(args);
  };
  if (onProgress) onProgress(0.2);
  let r = await tryRun(true);
  let soundLost = false;
  if (r.code !== 0 || !okSize(out, 4096)) { r = await tryRun(false); soundLost = !!(sys || mic); }   // damaged sound: keep at least the picture
  if (r.code !== 0 || !okSize(out, 4096)) throw new Error('The recording could not be saved: ' + String(r.err || '').slice(-200));
  if (onProgress) onProgress(1);
  fs.rm(dir, { recursive: true, force: true }, () => {});
  return { file: out, soundLost };
}

function discard(id) {
  const dir = path.join(os.tmpdir(), path.basename(String(id)));
  if (path.basename(dir).startsWith('reelix_rec_')) fs.rmSync(dir, { recursive: true, force: true });
  return true;
}

module.exports = { scan, save, discard };
