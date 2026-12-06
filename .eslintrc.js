/*
 * ESLint 配置
 * 代码全部是 CommonJS（云函数是 Node CJS、小游戏对 require 支持最稳），所以 sourceType 用 script
 */
module.exports = {
  root: true,
  env: {
    es2021: true,
    browser: true,
    node: true,
  },
  parserOptions: {
    ecmaVersion: 2021,
    sourceType: 'script',
  },
  globals: {
    wx: 'readonly',
    GameGlobal: 'readonly',
    App: 'readonly',
    Page: 'readonly',
    Component: 'readonly',
    getCurrentPages: 'readonly',
    requirePlugin: 'readonly',
    requireMiniProgram: 'readonly',
    sharedCanvas: 'readonly',
  },
  extends: 'eslint:recommended',
  rules: {
    // 本项目里空 catch 是常见的「拿不到就算了」写法
    'no-empty': ['warn', { allowEmptyCatch: true }],
    // 大量 wx.xxx 回调里的 unused 参数/变量先降级为警告，逐步清理
    'no-unused-vars': ['warn', { args: 'none' }],
    'no-useless-escape': 'warn',
    'no-fallthrough': 'warn',
    'no-console': 'off',
  },
  overrides: [
    {
      files: ['tools/*.js'],
      rules: {
        // 测试脚本按段落就地定义小函数是可读的写法，不强制提到文件根
        'no-inner-declarations': 'off',
      },
    },
  ],
}
