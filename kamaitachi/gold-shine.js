// 金のしおり: 光の演出の発生タイミング制御。
// 元ゲーム(しおり選択画面)を実機相当のエミュレーションで計測した結果:
//  - 光は一定周期ではなく、ランダムな間隔で走る
//  - 間隔の最短は約57フレーム(約0.95秒)、平均は約463フレーム(約7.7秒)、
//    長いものは2000フレーム(約37秒)を超える (指数分布に近い)
//  - 1回の演出は約0.33秒 (CSS側の gold-shine アニメーション)
(function () {
  'use strict';

  var MIN_MS = 950;      // 最短間隔
  var MEAN_EXTRA_MS = 6750; // 最短間隔を超える部分の平均 (合計の平均 ≒ 7.7秒)
  var RUN_MS = 340;      // CSSアニメーション(334ms)の終了を待つ時間

  var body = document.body;
  var reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var timer = 0;

  function nextDelay() {
    // 指数分布: -ln(1-U) * 平均
    return MIN_MS + (-Math.log(1 - Math.random())) * MEAN_EXTRA_MS;
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(run, nextDelay());
  }

  function run() {
    // 金のしおり表示中・タブが見えている・動きを減らす設定でない場合のみ演出する
    if (!body.classList.contains('bg-gold') || document.hidden || (reduce && reduce.matches)) {
      schedule();
      return;
    }
    body.classList.add('gold-shine');
    setTimeout(function () {
      body.classList.remove('gold-shine');
      schedule();
    }, RUN_MS);
  }

  schedule();
})();
