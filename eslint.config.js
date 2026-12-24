import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'backup-offline/**/*', 'public/**/*', 'scripts/**/*', 'server.js', 'lib/**/*']
  },
  firebaseRulesPlugin.configs['flat/recommended']
];
