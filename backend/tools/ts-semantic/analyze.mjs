/**
 * Code Atlas TypeScript semantic helper.
 *
 * Reads a JSON request from stdin:
 *   { root: string, files: string[], limit?: number }
 * Writes JSON to stdout.
 *
 * The TypeScript Compiler API is used purely for parsing, symbol resolution and type checking.
 * Project code is never executed. No network access is performed.
 */
import ts from "typescript";
import path from "node:path";
import fs from "node:fs";
import process from "node:process";

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", reject);
  });
}

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function main(req) {
  const root = path.resolve(req.root);
  const requestedFiles = [...new Set((req.files || []).map((f) => path.resolve(f)))];
  const fileSet = new Set(requestedFiles);
  const limit = req.limit || 3000;
  if (fileSet.size === 0) return { ok: true, skipped: "no files", files: {} };
  if (fileSet.size > limit) {
    return { ok: true, skipped: `too many files (${fileSet.size} > ${limit})`, files: {} };
  }

  let compilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.Preserve,
    allowJs: true,
    checkJs: false,
    noEmit: true,
    skipLibCheck: true,
    esModuleInterop: true,
    resolveJsonModule: true,
    allowSyntheticDefaultImports: true,
    baseUrl: root,
  };
  let projectReferences;
  const configPath = ts.findConfigFile(root, ts.sys.fileExists, "tsconfig.json");
  if (configPath) {
    const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
    if (!configFile.error) {
      const parsed = ts.parseJsonConfigFileContent(
        configFile.config,
        ts.sys,
        path.dirname(configPath)
      );
      compilerOptions = {
        ...parsed.options,
        ...compilerOptions,
        // Force read-only, no-emit settings; keep parsed paths/baseUrl/jsx settings.
        baseUrl: parsed.options.baseUrl || root,
        noEmit: true,
        allowJs: true,
        skipLibCheck: true,
        checkJs: false,
      };
    }
  }

  const host = ts.createCompilerHost(compilerOptions, true);
  const program = ts.createProgram({
    rootNames: [...fileSet],
    options: compilerOptions,
    host,
  });
  const checker = program.getTypeChecker();
  const files = {};

  const rel = (fileName) => {
    const relPath = toPosix(path.relative(root, path.resolve(fileName)));
    return relPath.startsWith("..") ? null : relPath;
  };
  const isProjectFile = (sf) => {
    if (!sf || sf.isDeclarationFile) return false;
    const r = rel(sf.fileName);
    if (!r || r.includes("node_modules/")) return false;
    return fileSet.has(path.resolve(sf.fileName));
  };
  const lineOf = (node) => {
    const sf = node.getSourceFile();
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  };
  const columnOf = (node) => {
    const sf = node.getSourceFile();
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).character + 1;
  };
  const endLineOf = (node) => {
    const sf = node.getSourceFile();
    return sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
  };
  const declName = (node) => {
    if (!node) return null;
    if (node.name && ts.isIdentifier(node.name)) return node.name.text;
    if (node.name && (ts.isStringLiteral(node.name) || ts.isNumericLiteral(node.name))) return node.name.text;
    if (ts.isConstructorDeclaration(node)) return "constructor";
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) return node.name.text;
    if (ts.isBindingElement(node) && ts.isIdentifier(node.name)) return node.name.text;
    if (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) return node.name?.text || null;
    return null;
  };
  const isDeclLike = (node) =>
    node &&
    (ts.isFunctionDeclaration(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isConstructorDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node) ||
      ts.isArrowFunction(node) ||
      ts.isFunctionExpression(node) ||
      ts.isClassDeclaration(node) ||
      ts.isClassExpression(node) ||
      ts.isVariableDeclaration(node));

  const importResolutions = [];
  const callResolutions = [];
  const jsxResolutions = [];
  const seenCalls = new Set();

  const resolveModule = (specifier, containingFile) => {
    const result = ts.resolveModuleName(specifier, containingFile, compilerOptions, host);
    const resolved = result.resolvedModule?.resolvedFileName;
    if (!resolved) return null;
    return rel(resolved);
  };

  for (const sourceFile of program.getSourceFiles()) {
    if (!isProjectFile(sourceFile)) continue;
    const relativeFile = rel(sourceFile.fileName);
    if (!relativeFile) continue;
    const fileInfo = (files[relativeFile] ||= {
      imports: [],
      calls: [],
      jsx: [],
      engines: "typescript-compiler-api",
    });

    const visit = (node) => {
      if (ts.isImportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const specifier = node.moduleSpecifier.text;
        fileInfo.imports.push({
          specifier,
          line: lineOf(node),
          resolved: resolveModule(specifier, sourceFile.fileName),
        });
      }
      if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const specifier = node.moduleSpecifier.text;
        fileInfo.imports.push({
          specifier,
          line: lineOf(node),
          resolved: resolveModule(specifier, sourceFile.fileName),
          reexport: true,
        });
      }
      if (ts.isCallExpression(node)) {
        let name = null;
        if (ts.isIdentifier(node.expression)) name = node.expression.text;
        else if (ts.isPropertyAccessExpression(node.expression)) name = node.expression.name.text;
        if (name === "require") {
          ts.forEachChild(node, visit);
          return;
        }
        const signature = checker.getResolvedSignature(node);
        const declaration = signature?.declaration;
        if (declaration) {
          const declFile = declaration.getSourceFile();
          if (isProjectFile(declFile) || (!declFile.isDeclarationFile && rel(declFile.fileName))) {
            const relFile = rel(declFile.fileName);
            const key = `${relativeFile}:${lineOf(node)}:${columnOf(node)}:${name || ""}`;
            if (relFile && !seenCalls.has(key)) {
              seenCalls.add(key);
              callResolutions.push({
                file: relativeFile,
                line: lineOf(node),
                column: columnOf(node),
                name: name,
                target_file: relFile,
                target_line: lineOf(declaration),
                target_end_line: endLineOf(declaration),
                target_name: declName(declaration),
                target_kind: ts.SyntaxKind[declaration.kind],
              });
            }
          }
        }
      }
      if (ts.isNewExpression(node)) {
        const signature = checker.getResolvedSignature(node);
        const declaration = signature?.declaration;
        if (declaration) {
          const declFile = declaration.getSourceFile();
          const relFile = rel(declFile.fileName);
          if (relFile) {
            const key = `${relativeFile}:${lineOf(node)}:${columnOf(node)}:new`;
            if (!seenCalls.has(key)) {
              seenCalls.add(key);
              callResolutions.push({
                file: relativeFile,
                line: lineOf(node),
                column: columnOf(node),
                name: node.expression.getText(sourceFile).split(".").pop(),
                target_file: relFile,
                target_line: lineOf(declaration),
                target_end_line: endLineOf(declaration),
                target_name: declName(declaration),
                target_kind: ts.SyntaxKind[declaration.kind],
                is_new: true,
              });
            }
          }
        }
      }
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName;
        if (tag && !ts.isJsxNamespacedName(tag)) {
          let symbol = checker.getSymbolAtLocation(tag);
          if (symbol && symbol.flags & ts.SymbolFlags.Alias) {
            try {
              symbol = checker.getAliasedSymbol(symbol);
            } catch {}
          }
          const declaration = symbol?.declarations?.find((d) => !d.getSourceFile().isDeclarationFile);
          if (declaration) {
            const relFile = rel(declaration.getSourceFile().fileName);
            if (relFile && isProjectFile(declaration.getSourceFile())) {
              jsxResolutions.push({
                file: relativeFile,
                line: lineOf(node),
                tag: tag.getText(sourceFile),
                target_file: relFile,
                target_line: lineOf(declaration),
                target_name: declName(declaration),
              });
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    fileInfo.calls = callResolutions.filter((c) => c.file === relativeFile);
    fileInfo.jsx = jsxResolutions.filter((c) => c.file === relativeFile);
  }

  return {
    ok: true,
    engine: "typescript-compiler-api",
    typescript: ts.version,
    file_count: [...fileSet].length,
    imports: importResolutions,
    calls: callResolutions,
    jsx: jsxResolutions,
    files,
  };
}

(async () => {
  try {
    const raw = await readStdin();
    const req = JSON.parse(raw || "{}");
    const result = main(req);
    process.stdout.write(JSON.stringify(result));
  } catch (error) {
    process.stdout.write(
      JSON.stringify({
        ok: false,
        error: String(error && error.stack ? error.stack : error),
      })
    );
    process.exitCode = 1;
  }
})();
