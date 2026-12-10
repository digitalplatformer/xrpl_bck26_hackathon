// この静的デモは受益者側のサンプルQRだけを受理する。映像は端末内で処理する。
function createReceptionReader(onRead) {
  const video = document.getElementById('qr-video');
  const status = document.getElementById('qr-status');
  const retry = document.getElementById('qr-retry');
  const demo = document.getElementById('qr-demo');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let active = false, complete = false, generation = 0, timer;

  function release() {
    generation++;
    clearTimeout(timer);
    if (video.srcObject) video.srcObject.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    video.hidden = true;
  }

  function finish(message) {
    release();
    complete = true;
    status.textContent = message;
    demo.hidden = retry.hidden = true;
    onRead();
    document.getElementById('reg-next').focus();
  }

  function fail(message) {
    release();
    status.textContent = message;
    retry.hidden = false;
  }

  async function start() {
    release();
    const token = generation;
    demo.hidden = false;
    retry.hidden = true;
    status.textContent = 'カメラの使用を許可してください。';
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        fail('この環境ではカメラを使えません。HTTPSまたはlocalhostで開いてください。');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (token !== generation) { stream.getTracks().forEach(track => track.stop()); return; }
      video.srcObject = stream;
      stream.getVideoTracks()[0].addEventListener('ended', () => {
        if (token === generation) fail('カメラとの接続が切れました。接続を確認してください。');
      });
      video.hidden = false;
      await video.play();
      if (token !== generation) return;
      status.textContent = '本人のスマホの受付用QRをカメラに映してください。';
      function scan() {
        if (token !== generation) return;
        if (video.readyState >= 2 && video.videoWidth) {
          canvas.width = Math.min(video.videoWidth, 640);
          canvas.height = Math.round(video.videoHeight * canvas.width / video.videoWidth);
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const qr = jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'dontInvert' });
          if (qr?.data === 'BCK26:DEMO:PHONE') { finish('受付用QRを読み取りました。'); return; }
          if (qr) status.textContent = 'このQRは受付用ではありません。避難者アプリの受付画面を映してください。';
        }
        timer = setTimeout(scan, 180);
      }
      scan();
    } catch (error) {
      if (token === generation) fail(error.name === 'NotAllowedError'
        ? 'カメラの使用が許可されていません。ブラウザの設定で許可してください。'
        : 'カメラを起動できません。接続や、ほかのアプリで使用中でないかを確認してください。');
    }
  }

  retry.addEventListener('click', start);
  demo.addEventListener('click', () => finish('デモ用の読み取りを完了しました。'));
  document.addEventListener('visibilitychange', () => {
    if (!active || complete) return;
    if (document.hidden) release(); else start();
  });
  window.addEventListener('pagehide', release);
  window.addEventListener('pageshow', event => { if (event.persisted && active && !complete) start(); });
  return {
    enter() { if (!active) { active = true; start(); } },
    leave() { if (active) { active = complete = false; release(); } },
    ready() { return complete; }
  };
}
