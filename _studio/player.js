// Only files selected by the owner. Audio never leaves this device.
export async function player(manage = false) {
  const db = await new Promise((ok, no) => {
    const r = indexedDB.open("taste-local-audio", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("audio");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  const store = () => db.transaction("audio", "readwrite").objectStore("audio");
  const data = await new Promise((ok, no) => {
    const r = store().get("player");
    r.onsuccess = () =>
      ok(r.result || { songs: [], volume: 0.35, visible: false });
    r.onerror = () => no(r.error);
  });
  const save = () => {
    store().put(data, "player").onerror = () => alert("기기 저장 실패");
  };
  const root = document.createElement("div");
  const track = document.createElement("audio");
  const title = document.createElement("strong");
  const art = new Image();
  art.width = 52;
  let current = 0;
  function play(i, auto = true) {
    const song = data.songs[i];
    if (!song) return;
    current = i;
    title.textContent = song.title + " · " + song.artist;
    if (track.src) URL.revokeObjectURL(track.src);
    track.src = URL.createObjectURL(song.file);
    track.volume = data.volume;
    art.hidden = !song.art;
    if (song.art) art.src = URL.createObjectURL(song.art);
    if (auto)
      track
        .play()
        .catch(() => alert("이 브라우저에서 재생할 수 없는 파일입니다."));
  }
  track.controls = true;
  track.onended = () => play((current + 1) % data.songs.length);
  const button = (t, fn) => {
    const el = document.createElement("button");
    el.textContent = t;
    el.onclick = fn;
    return el;
  };
  const draw = () => {
    root.replaceChildren();
    if (manage) {
      root.innerHTML =
        '<p>내 기기 전용 · 직접 선택한 파일만 이 브라우저에 저장됩니다. 방문자에게 전송되지 않습니다.</p><label><input type="checkbox"> 홈에 표시</label>　기본 음량 <input type="range" min="0" max="1" step="0.01"><p>곡 추가 <input type="file" accept="audio/*" multiple></p>';
      const [visible, volume, add] = root.querySelectorAll("input");
      visible.checked = data.visible;
      visible.onchange = () => {
        data.visible = visible.checked;
        save();
      };
      volume.value = data.volume;
      volume.onchange = () => {
        track.volume = data.volume = +volume.value;
        save();
      };
      add.onchange = () => {
        for (const file of add.files)
          data.songs.push({ file, title: file.name, artist: "" });
        save();
        draw();
      };
      data.songs.forEach((song, i) => {
        const row = document.createElement("div");
        row.className = "entry";
        for (const k of ["title", "artist"]) {
          const x = document.createElement("input");
          x.placeholder = k === "title" ? "제목" : "아티스트";
          x.value = song[k];
          x.onchange = () => {
            song[k] = x.value;
            save();
          };
          row.append(x);
        }
        const cover = document.createElement("input");
        cover.type = "file";
        cover.accept = "image/*";
        cover.onchange = () => {
          song.art = cover.files[0];
          save();
        };
        row.append(
          "앨범",
          cover,
          button("↑", () => {
            if (i) {
              data.songs.splice(i, 1);
              data.songs.splice(i - 1, 0, song);
              save();
              draw();
            }
          }),
          button("재생", () => play(i)),
          button("삭제", () => {
            track.pause();
            data.songs.splice(i, 1);
            save();
            draw();
          }),
        );
        root.append(row);
      });
    }
    if (data.songs.length && (manage || data.visible)) {
      root.append(
        art,
        title,
        track,
        button("다음 곡", () => play((current + 1) % data.songs.length)),
      );
      play(0, false);
    }
  };
  root.className = "row";
  (manage
    ? document.querySelector("#admin")
    : document.querySelector("#notice")
  ).append(root);
  draw();
}
