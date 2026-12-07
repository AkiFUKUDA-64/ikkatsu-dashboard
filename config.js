// 公開してよい値だけ（APIのURLとOAuthクライアントID）。データ・トークン・メールアドレスは置かない。
var RULES_LABEL = '除外ルール';   // 「除外ルール」画面の表示名（メニュー・タブ・見出し・案内文）。名前を変えるときはここだけ
var APP_VERSION = 'v16';   // 画面の版（version.json・sw.js の CACHE・?v= と合わせて上げる）
window.APP_CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycbwnGt6RZe267ZcLM09oLqVRS7jVY3KsfgNpHe1zqiMQHkHEsBWd-IYhhWrYMrP_5ELo/exec',
  CLIENT_ID: '1013596543182-2eb9993bmeap28i1k4lo65rrchccvkbq.apps.googleusercontent.com'
};
