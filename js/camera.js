// カメラ（dashboard-camera から移植）。撮った写真は「ドライブに保存」を押したときだけ API の capture_save で送る。
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var MAX_SIDE = 1600, QUALITY = 0.85;
  var stream = null, lastFile = null, lastDataUrl = null, resumeOnReturn = false, opened = false;

  function setStatus(msg, isError) { $('cvStatus').textContent = msg || ''; $('cvStatus').className = isError ? 'error' : ''; }
  function show(state) {
    $('cvIdleBar').classList.toggle('hidden', state !== 'idle');
    $('cvLiveBar').classList.toggle('hidden', state !== 'live');
    $('cvPreviewBar').classList.toggle('hidden', state !== 'preview');
    $('cvVideo').classList.toggle('hidden', state !== 'live');
    $('cvPhoto').classList.toggle('hidden', state !== 'preview');
    $('cvMsg').classList.toggle('hidden', state === 'live' || state === 'preview');
  }
  function stopCamera() {
    if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
    $('cvVideo').srcObject = null;
  }
  function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      $('cvMsg').textContent = 'このブラウザではカメラを使えません'; show('idle'); return;
    }
    setStatus(''); $('cvMsg').textContent = '';
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false
    }).then(function (s) {
      if (!opened) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
      stream = s; $('cvVideo').srcObject = s; show('live');
    }).catch(function (e) {
      $('cvMsg').textContent = 'カメラを開けませんでした（' + e.name + '）'; show('idle');
    });
  }

  function open() {
    opened = true; lastDataUrl = null; lastFile = null;
    $('camView').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    startCamera();
  }
  function close() {
    if (!opened) return;
    opened = false; stopCamera();
    $('camView').classList.add('hidden');
    document.body.style.overflow = '';
  }
  window.Camera = { open: open, close: close };

  document.addEventListener('DOMContentLoaded', function () {
    $('camOpen').onclick = open;
    $('cvBack').onclick = close;
    $('cvOpenCam').onclick = startCamera;

    // 撮影：映像の一コマを切り取る（シャッター音なし）。保存はユーザーが選んだときだけ。
    $('cvShoot').onclick = function () {
      var video = $('cvVideo');
      if (!stream || !video.videoWidth) { setStatus('映像の準備ができていません', true); return; }
      var w = video.videoWidth, h = video.videoHeight, s = Math.min(1, MAX_SIDE / Math.max(w, h));
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(w * s); canvas.height = Math.round(h * s);
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      lastDataUrl = canvas.toDataURL('image/jpeg', QUALITY);
      $('cvPhoto').src = lastDataUrl;
      stopCamera();
      $('cvSaveDrive').disabled = false; $('cvSaveDrive').textContent = 'ドライブに保存';
      $('cvShare').disabled = true;
      setStatus('');
      show('preview');
      canvas.toBlob(function (blob) {
        lastFile = new File([blob], 'photo_' + Date.now() + '.jpg', { type: 'image/jpeg' });
        var ok = navigator.canShare && navigator.canShare({ files: [lastFile] });
        $('cvShare').disabled = !ok;
        if (!ok) setStatus('共有できないときは、画像を長押しして保存してください');
      }, 'image/jpeg', QUALITY);
    };

    $('cvRetake').onclick = function () { lastDataUrl = null; lastFile = null; setStatus(''); startCamera(); };

    $('cvSaveDrive').onclick = function () {
      if (!lastDataUrl) return;
      var btn = this;
      btn.disabled = true;
      setStatus('ドライブに保存中…');
      RUN.withSuccessHandler(function (r) {
        if (r.ok) { setStatus('ドライブに保存しました: ' + r.name); btn.textContent = 'ドライブに保存済み'; }
        else { setStatus('保存できませんでした（' + r.error + '）', true); btn.disabled = false; }
      }).withFailureHandler(function (e) {
        setStatus('保存できませんでした: ' + e.message, true); btn.disabled = false;
      }).captureSave({ image: lastDataUrl });
    };

    $('cvShare').onclick = function () {
      if (!lastFile) return;
      navigator.share({ files: [lastFile] })
        .catch(function (e) { if (e.name !== 'AbortError') setStatus('共有できませんでした: ' + e.message, true); });
    };

    // 別のアプリに切り替えたらカメラを止め、撮影中だった場合だけ戻ったときに再開
    document.addEventListener('visibilitychange', function () {
      if (!opened) return;
      if (document.hidden) {
        if (stream) { resumeOnReturn = !$('cvLiveBar').classList.contains('hidden'); stopCamera(); }
      } else if (resumeOnReturn) { resumeOnReturn = false; startCamera(); }
    });
  });
})();
