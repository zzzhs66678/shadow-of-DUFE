'use strict';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- Webpack loads its build-only loader through CommonJS.
const ts = require('typescript');

function isConfirm(node) {
  return ts.isCallExpression(node) && (
    ts.isIdentifier(node.expression) && node.expression.text === 'confirm' ||
    ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'window' && node.expression.name.text === 'confirm'
  );
}

// Run at the build boundary only. The website's tracked TSX and its browser
// build remain unchanged, including the synchronous browser confirmation API.
module.exports = function sourceCompatibility(source) {
  const match = /[\\/]app[\\/](DufeHubV2\.tsx|CampusAlbum\.tsx|use-campus-motion\.ts)$/.exec(this.resourcePath || '');
  if (!match) return source;
  const kind = match[1];
  if (kind === 'DufeHubV2.tsx') {
    const original = ts.createSourceFile(this.resourcePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const component = original.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'HubApp');
    const containsReturn = node => {
      if (ts.isFunctionLike(node)) return false;
      if (ts.isReturnStatement(node)) return true;
      return ts.forEachChild(node, containsReturn) === true;
    };
    // The website has loading/error early returns. The lifecycle hook must run
    // on those renders as well as the final workspace render.
    const mainReturn = component?.body?.statements.find(containsReturn);
    if (!mainReturn) throw new Error('Missing original website account owner for native account lifecycle.');
    const edits = [{ at: mainReturn.getStart(original), end: mainReturn.getStart(original), text: `
      useEffect(() => {
        const changed = () => {
          invalidatePersonalRequests();
          setCloudSyncReady(false);
          setPersonalCacheOwner("");
          if (!window.__dufeshNativeAuth.state().userId) {
            const anonymous = normalizeSavedState(readPersonalStorage(localStorage, anonymousPersonalScope));
            setPersonalScope(anonymousPersonalScope);
            savedRef.current = anonymous;
            setSaved(anonymous);
            setCloudUserId("");
            setCloudSyncStatus("local");
            setAccount(current => ({...current, status:"loading", user:null, session:null}));
          }
          setAuthRevision(current => current + 1);
        };
        window.addEventListener("dufesh-native-auth-changed", changed);
        return () => window.removeEventListener("dufesh-native-auth-changed", changed);
      }, []);
    ` }];
    let loginCount = 0, footerCount = 0;
    function nativeBoundaries(node) {
      if (ts.isJsxAttribute(node) && node.name.text === 'onLogin' && node.parent?.parent?.tagName?.getText(original) === 'MePage') {
        loginCount++;
        edits.push({ at: node.getStart(original), end: node.end, text: 'onLogin={() => { void window.__dufeshNativeAuth.startLogin(); }}' });
      }
      if (ts.isJsxOpeningElement(node) && node.tagName.getText(original) === 'footer' && node.attributes.properties.some(attr =>
        ts.isJsxAttribute(attr) && attr.name.text === 'className' && ts.isStringLiteral(attr.initializer) && attr.initializer.text === 'account-actions')) {
        footerCount++;
        edits.push({ at: node.end, end: node.end, text: '<NativeWechatBinding userId={account.user?.id} username={account.user?.username} />' });
      }
      ts.forEachChild(node, nativeBoundaries);
    }
    nativeBoundaries(original);
    if (loginCount !== 1 || footerCount !== 1) throw new Error('Original account boundaries changed; review native adaptation.');
    for (const edit of edits.sort((a, b) => b.at - a.at)) source = source.slice(0, edit.at) + edit.text + source.slice(edit.end);
    source = 'import { NativeWechatBinding } from "dufesh-native-auth-panel";\n' + source;
  }
  const file = ts.createSourceFile(this.resourcePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const owners = new Set();
  function find(node) {
    if (kind === 'DufeHubV2.tsx' && isConfirm(node)) {
      let parent = node.parent;
      while (parent && !ts.isFunctionLike(parent)) parent = parent.parent;
      if (!parent || !(ts.isArrowFunction(parent) || ts.isFunctionDeclaration(parent) || ts.isFunctionExpression(parent))) {
        throw new Error('The website confirmation has no adaptable event function.');
      }
      owners.add(parent);
    }
    ts.forEachChild(node, find);
  }
  find(file);
  if (kind === 'DufeHubV2.tsx' && !owners.size) return source;
  const result = ts.transform(file, [context => {
    const factory = context.factory;
    function inEntryEffect(node) {
      for (let parent = node.parent; parent; parent = parent.parent) {
        if (ts.isFunctionDeclaration(parent) && parent.name?.text === 'useCampusEntry') return true;
      }
      return false;
    }
    function declaresMedia(node) {
      return ts.isVariableStatement(node) && node.declarationList.declarations.some(declaration =>
        ts.isIdentifier(declaration.name) && declaration.name.text === 'media' && declaration.initializer &&
        ts.isCallExpression(declaration.initializer) && declaration.initializer.expression.getText(file) === 'window.matchMedia');
    }
    function visit(node) {
      if (kind === 'DufeHubV2.tsx' && isConfirm(node)) return factory.createAwaitExpression(factory.updateCallExpression(node,
        factory.createPropertyAccessExpression(factory.createIdentifier('window'), '__dufeshConfirm'), node.typeArguments,
        node.arguments.map(argument => ts.visitNode(argument, visit))));
      if (kind === 'CampusAlbum.tsx' && ts.isCallExpression(node) && ts.isIdentifier(node.expression) &&
          node.expression.text === 'setOpen' && node.arguments.length === 1 && node.arguments[0].kind === ts.SyntaxKind.TrueKeyword) {
        return factory.createCallExpression(factory.createPropertyAccessExpression(factory.createIdentifier('window'), '__dufeshPreviewCampus'),
          undefined, [factory.createIdentifier('photos'), factory.createIdentifier('journey')]);
      }
      if (kind === 'use-campus-motion.ts' && ts.isBlock(node) && inEntryEffect(node) && node.statements.some(declaresMedia)) {
        const statements = [];
        for (const statement of node.statements) {
          statements.push(ts.visitNode(statement, visit));
          if (declaresMedia(statement)) statements.push(factory.createIfStatement(
            factory.createPropertyAccessExpression(factory.createIdentifier('media'), 'matches'), factory.createReturnStatement()));
        }
        return factory.updateBlock(node, statements);
      }
      const next = ts.visitEachChild(node, visit, context);
      if (!owners.has(node)) return next;
      const modifiers = next.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.AsyncKeyword)
        ? next.modifiers : factory.createNodeArray([...(next.modifiers || []), factory.createModifier(ts.SyntaxKind.AsyncKeyword)]);
      if (ts.isArrowFunction(next)) return factory.updateArrowFunction(next, modifiers, next.typeParameters, next.parameters, next.type, next.equalsGreaterThanToken, next.body);
      if (ts.isFunctionDeclaration(next)) return factory.updateFunctionDeclaration(next, modifiers, next.asteriskToken, next.name, next.typeParameters, next.parameters, next.type, next.body);
      return factory.updateFunctionExpression(next, modifiers, next.asteriskToken, next.name, next.typeParameters, next.parameters, next.type, next.body);
    }
    return root => ts.visitNode(root, visit);
  }]);
  try { return ts.createPrinter({ newLine: ts.NewLineKind.LineFeed }).printFile(result.transformed[0]); }
  finally { result.dispose(); }
};
