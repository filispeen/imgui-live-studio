import { createStylePreset } from '../model/defaults';
import {
  IMGUI_COLOR_SLOTS,
  type ImGuiColorSlot,
  type ImGuiStyleConfig,
  type ImGuiStylePresetId,
  type RgbaColor,
} from '../model/types';
import {
  type CppToken,
  parseImVec2Expr,
  parseImVec4Expr,
  parseNumericExpr,
} from './cppLexer';

export interface StyleWarning {
  line: number;
  code: 'UNSUPPORTED_STYLE_FIELD' | 'UNSUPPORTED_COLOR_SLOT';
  message: string;
}

export interface StyleParseResult {
  style: ImGuiStyleConfig;
  styleFound: boolean;
  fieldsImported: number;
  colorsImported: number;
  warnings: StyleWarning[];
  /** Token index ranges [startIdx, endIdx] (inclusive) consumed by style statements */
  consumedTokenRanges: Array<{ startIdx: number; endIdx: number }>;
}

const VALID_COLOR_SLOTS = new Set<string>(IMGUI_COLOR_SLOTS);

const FLOAT_STYLE_FIELDS: Record<
  string,
  keyof Pick<
    ImGuiStyleConfig,
    | 'alpha'
    | 'disabledAlpha'
    | 'windowRounding'
    | 'windowBorderSize'
    | 'childRounding'
    | 'childBorderSize'
    | 'popupRounding'
    | 'popupBorderSize'
    | 'frameRounding'
    | 'frameBorderSize'
    | 'indentSpacing'
    | 'scrollbarSize'
    | 'scrollbarRounding'
    | 'grabMinSize'
    | 'grabRounding'
    | 'tabRounding'
    | 'tabBorderSize'
  >
> = {
  Alpha: 'alpha',
  DisabledAlpha: 'disabledAlpha',
  WindowRounding: 'windowRounding',
  WindowBorderSize: 'windowBorderSize',
  ChildRounding: 'childRounding',
  ChildBorderSize: 'childBorderSize',
  PopupRounding: 'popupRounding',
  PopupBorderSize: 'popupBorderSize',
  FrameRounding: 'frameRounding',
  FrameBorderSize: 'frameBorderSize',
  IndentSpacing: 'indentSpacing',
  ScrollbarSize: 'scrollbarSize',
  ScrollbarRounding: 'scrollbarRounding',
  GrabMinSize: 'grabMinSize',
  GrabRounding: 'grabRounding',
  TabRounding: 'tabRounding',
  TabBorderSize: 'tabBorderSize',
};

const VEC2_STYLE_FIELDS: Record<
  string,
  keyof Pick<
    ImGuiStyleConfig,
    'windowPadding' | 'framePadding' | 'itemSpacing' | 'itemInnerSpacing' | 'cellPadding'
  >
> = {
  WindowPadding: 'windowPadding',
  FramePadding: 'framePadding',
  ItemSpacing: 'itemSpacing',
  ItemInnerSpacing: 'itemInnerSpacing',
  CellPadding: 'cellPadding',
};

function colorsClose(a: RgbaColor, b: RgbaColor): boolean {
  return (
    Math.abs(a.r - b.r) < 0.015 &&
    Math.abs(a.g - b.g) < 0.015 &&
    Math.abs(a.b - b.b) < 0.015 &&
    Math.abs(a.a - b.a) < 0.015
  );
}

function stylesMatchPreset(style: ImGuiStyleConfig, presetId: ImGuiStylePresetId): boolean {
  const ref = createStylePreset(presetId);
  const floatKeys = Object.values(FLOAT_STYLE_FIELDS);
  for (const key of floatKeys) {
    if (Math.abs(style[key] - ref[key]) > 0.015) return false;
  }
  const vec2Keys = Object.values(VEC2_STYLE_FIELDS);
  for (const key of vec2Keys) {
    if (Math.abs(style[key].x - ref[key].x) > 0.015 || Math.abs(style[key].y - ref[key].y) > 0.015) {
      return false;
    }
  }
  for (const slot of IMGUI_COLOR_SLOTS) {
    if (!colorsClose(style.colors[slot], ref.colors[slot])) return false;
  }
  return true;
}

function nextCodeTokenIndex(tokens: readonly CppToken[], from: number): number {
  let i = from;
  while (i < tokens.length && (tokens[i].kind === 'comment' || tokens[i].kind === 'preprocessor')) {
    i++;
  }
  return i;
}

function findSemicolon(tokens: readonly CppToken[], from: number): number {
  let parenDepth = 0;
  let braceDepth = 0;
  for (let i = from; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.kind !== 'punct') continue;
    if (tok.value === '(') parenDepth++;
    else if (tok.value === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (tok.value === '{') braceDepth++;
    else if (tok.value === '}') {
      if (braceDepth === 0) return i - 1;
      braceDepth--;
    } else if (tok.value === ';' && parenDepth === 0 && braceDepth === 0) {
      return i;
    }
  }
  return tokens.length - 1;
}

/**
 * Extracts `ImGui::StyleColorsDark/Light/Classic()`, `style.<Field> = ...`, and
 * `style.Colors[ImGuiCol_*] = ImVec4(...)` assignments from tokenized C++ source.
 */
export function parseImGuiStyle(tokens: readonly CppToken[]): StyleParseResult {
  let style: ImGuiStyleConfig = createStylePreset('Dark');
  let styleFound = false;
  let fieldsImported = 0;
  let colorsImported = 0;
  const warnings: StyleWarning[] = [];
  const consumedTokenRanges: Array<{ startIdx: number; endIdx: number }> = [];

  // Track aliases bound to ImGui::GetStyle() (defaulting to common names "style" and "colors")
  const styleVarNames = new Set<string>(['style']);
  const colorsVarNames = new Set<string>(['colors']);

  const len = tokens.length;
  let i = 0;

  while (i < len) {
    const tok = tokens[i];
    if (tok.kind === 'comment' || tok.kind === 'preprocessor') {
      i++;
      continue;
    }

    // 1. ImGui::StyleColorsDark() / Light() / Classic()
    if (
      tok.kind === 'ident' &&
      tok.value === 'ImGui' &&
      tokens[i + 1]?.kind === 'punct' &&
      tokens[i + 1].value === '::' &&
      tokens[i + 2]?.kind === 'ident'
    ) {
      const fnName = tokens[i + 2].value;
      if (
        fnName === 'StyleColorsDark' ||
        fnName === 'StyleColorsLight' ||
        fnName === 'StyleColorsClassic'
      ) {
        const presetId: ImGuiStylePresetId =
          fnName === 'StyleColorsLight'
            ? 'Light'
            : fnName === 'StyleColorsClassic'
            ? 'Classic'
            : 'Dark';
        style = createStylePreset(presetId);
        styleFound = true;
        const semi = findSemicolon(tokens, i + 3);
        consumedTokenRanges.push({ startIdx: i, endIdx: semi });
        i = semi + 1;
        continue;
      }

      // Direct ImGui::GetStyle().Field = ... or ImGui::GetStyle().Colors[ImGuiCol_*] = ...
      if (fnName === 'GetStyle') {
        const afterGet = nextCodeTokenIndex(tokens, i + 3);
        if (tokens[afterGet]?.kind === 'punct' && tokens[afterGet].value === '(') {
          const closeP = nextCodeTokenIndex(tokens, afterGet + 1);
          if (tokens[closeP]?.kind === 'punct' && tokens[closeP].value === ')') {
            const dotIdx = nextCodeTokenIndex(tokens, closeP + 1);
            if (tokens[dotIdx]?.kind === 'punct' && (tokens[dotIdx].value === '.' || tokens[dotIdx].value === '->')) {
              const semi = findSemicolon(tokens, dotIdx + 1);
              const applied = parseMemberStyleAssignment(
                tokens,
                dotIdx + 1,
                semi,
                style,
                warnings,
              );
              if (applied.matched) {
                styleFound = true;
                fieldsImported += applied.fieldsAdded;
                colorsImported += applied.colorsAdded;
                consumedTokenRanges.push({ startIdx: i, endIdx: semi });
                i = semi + 1;
                continue;
              }
            }
          }
        }
      }
    }

    // 2. Detect `ImGuiStyle& s = ImGui::GetStyle();` or `auto& s = ImGui::GetStyle();`
    //    and `ImVec4* cols = ImGui::GetStyle().Colors;` or `ImVec4* cols = style.Colors;`
    if (
      tok.kind === 'ident' &&
      (tok.value === 'ImGuiStyle' || tok.value === 'auto' || tok.value === 'ImVec4')
    ) {
      const semi = findSemicolon(tokens, i);
      const stmt = tokens.slice(i, semi + 1).filter((t) => t.kind !== 'comment' && t.kind !== 'preprocessor');
      const eqPos = stmt.findIndex((t) => t.kind === 'punct' && t.value === '=');
      if (eqPos >= 2) {
        const varTok = stmt[eqPos - 1];
        const rhs = stmt.slice(eqPos + 1, stmt[stmt.length - 1]?.value === ';' ? -1 : undefined);
        const rhsStr = rhs.map((t) => t.value).join('');
        if (varTok?.kind === 'ident') {
          if (rhsStr === 'ImGui::GetStyle()' || rhsStr === '&ImGui::GetStyle()') {
            styleVarNames.add(varTok.value);
            styleFound = true;
            consumedTokenRanges.push({ startIdx: i, endIdx: semi });
            i = semi + 1;
            continue;
          }
          if (
            rhsStr === 'ImGui::GetStyle().Colors' ||
            [...styleVarNames].some((name) => rhsStr === `${name}.Colors` || rhsStr === `${name}->Colors`)
          ) {
            colorsVarNames.add(varTok.value);
            styleFound = true;
            consumedTokenRanges.push({ startIdx: i, endIdx: semi });
            i = semi + 1;
            continue;
          }
        }
      }
    }

    // 3. `style.<Field> = ...;` or `style.Colors[ImGuiCol_*] = ...;`
    if (tok.kind === 'ident' && styleVarNames.has(tok.value)) {
      const opIdx = nextCodeTokenIndex(tokens, i + 1);
      if (tokens[opIdx]?.kind === 'punct' && (tokens[opIdx].value === '.' || tokens[opIdx].value === '->')) {
        const semi = findSemicolon(tokens, opIdx + 1);
        const applied = parseMemberStyleAssignment(tokens, opIdx + 1, semi, style, warnings);
        if (applied.matched) {
          styleFound = true;
          fieldsImported += applied.fieldsAdded;
          colorsImported += applied.colorsAdded;
          consumedTokenRanges.push({ startIdx: i, endIdx: semi });
          i = semi + 1;
          continue;
        }
      }
    }

    // 4. `colors[ImGuiCol_*] = ImVec4(...);`
    if (tok.kind === 'ident' && colorsVarNames.has(tok.value)) {
      const bracketIdx = nextCodeTokenIndex(tokens, i + 1);
      if (tokens[bracketIdx]?.kind === 'punct' && tokens[bracketIdx].value === '[') {
        const semi = findSemicolon(tokens, bracketIdx + 1);
        const applied = parseColorSlotAssignment(tokens, bracketIdx, semi, style, warnings);
        if (applied.matched) {
          styleFound = true;
          colorsImported += applied.colorsAdded;
          consumedTokenRanges.push({ startIdx: i, endIdx: semi });
          i = semi + 1;
          continue;
        }
      }
    }

    i++;
  }

  // If style matches Midnight or Nordic preset closely, restore that preset ID for clean round-trips
  if (styleFound) {
    if (stylesMatchPreset(style, 'Midnight')) {
      style.preset = 'Midnight';
    } else if (stylesMatchPreset(style, 'Nordic')) {
      style.preset = 'Nordic';
    }
  }

  return {
    style,
    styleFound,
    fieldsImported,
    colorsImported,
    warnings,
    consumedTokenRanges,
  };
}

function parseColorSlotAssignment(
  tokens: readonly CppToken[],
  openBracketIdx: number,
  semiIdx: number,
  style: ImGuiStyleConfig,
  warnings: StyleWarning[],
): { matched: boolean; colorsAdded: number } {
  const slotTokIdx = nextCodeTokenIndex(tokens, openBracketIdx + 1);
  const slotTok = tokens[slotTokIdx];
  if (!slotTok || slotTok.kind !== 'ident' || !slotTok.value.startsWith('ImGuiCol_')) {
    return { matched: false, colorsAdded: 0 };
  }
  const closeBracketIdx = nextCodeTokenIndex(tokens, slotTokIdx + 1);
  if (tokens[closeBracketIdx]?.kind !== 'punct' || tokens[closeBracketIdx].value !== ']') {
    return { matched: false, colorsAdded: 0 };
  }
  const eqIdx = nextCodeTokenIndex(tokens, closeBracketIdx + 1);
  if (tokens[eqIdx]?.kind !== 'punct' || tokens[eqIdx].value !== '=') {
    return { matched: false, colorsAdded: 0 };
  }

  const endRhs = tokens[semiIdx]?.value === ';' ? semiIdx : semiIdx + 1;
  const rhs = tokens.slice(eqIdx + 1, endRhs);
  const color = parseImVec4Expr(rhs);
  const slotName = slotTok.value.slice('ImGuiCol_'.length);

  if (!VALID_COLOR_SLOTS.has(slotName)) {
    warnings.push({
      line: slotTok.line,
      code: 'UNSUPPORTED_COLOR_SLOT',
      message: `Unsupported ImGuiCol slot "${slotTok.value}" ignored during style import.`,
    });
    return { matched: true, colorsAdded: 0 };
  }

  if (!color) {
    warnings.push({
      line: slotTok.line,
      code: 'UNSUPPORTED_STYLE_FIELD',
      message: `Could not parse RGBA color expression for "${slotTok.value}".`,
    });
    return { matched: true, colorsAdded: 0 };
  }

  style.colors[slotName as ImGuiColorSlot] = color;
  return { matched: true, colorsAdded: 1 };
}

function parseMemberStyleAssignment(
  tokens: readonly CppToken[],
  memberIdx: number,
  semiIdx: number,
  style: ImGuiStyleConfig,
  warnings: StyleWarning[],
): { matched: boolean; fieldsAdded: number; colorsAdded: number } {
  const fieldTokIdx = nextCodeTokenIndex(tokens, memberIdx);
  const fieldTok = tokens[fieldTokIdx];
  if (!fieldTok || fieldTok.kind !== 'ident') {
    return { matched: false, fieldsAdded: 0, colorsAdded: 0 };
  }

  if (fieldTok.value === 'Colors') {
    const bracketIdx = nextCodeTokenIndex(tokens, fieldTokIdx + 1);
    if (tokens[bracketIdx]?.kind === 'punct' && tokens[bracketIdx].value === '[') {
      const res = parseColorSlotAssignment(tokens, bracketIdx, semiIdx, style, warnings);
      return { matched: res.matched, fieldsAdded: 0, colorsAdded: res.colorsAdded };
    }
    return { matched: false, fieldsAdded: 0, colorsAdded: 0 };
  }

  const eqIdx = nextCodeTokenIndex(tokens, fieldTokIdx + 1);
  if (tokens[eqIdx]?.kind !== 'punct' || tokens[eqIdx].value !== '=') {
    return { matched: false, fieldsAdded: 0, colorsAdded: 0 };
  }

  const endRhs = tokens[semiIdx]?.value === ';' ? semiIdx : semiIdx + 1;
  const rhs = tokens.slice(eqIdx + 1, endRhs);

  const floatProp = FLOAT_STYLE_FIELDS[fieldTok.value];
  if (floatProp) {
    const num = parseNumericExpr(rhs);
    if (num !== null) {
      if (floatProp === 'alpha' || floatProp === 'disabledAlpha') {
        style[floatProp] = Math.min(1, Math.max(0, num));
      } else {
        style[floatProp] = Math.max(0, num);
      }
      return { matched: true, fieldsAdded: 1, colorsAdded: 0 };
    }
    warnings.push({
      line: fieldTok.line,
      code: 'UNSUPPORTED_STYLE_FIELD',
      message: `Could not evaluate numeric value for style.${fieldTok.value}.`,
    });
    return { matched: true, fieldsAdded: 0, colorsAdded: 0 };
  }

  const vec2Prop = VEC2_STYLE_FIELDS[fieldTok.value];
  if (vec2Prop) {
    const vec = parseImVec2Expr(rhs);
    if (vec) {
      style[vec2Prop] = { x: Math.max(0, vec.x), y: Math.max(0, vec.y) };
      return { matched: true, fieldsAdded: 1, colorsAdded: 0 };
    }
    warnings.push({
      line: fieldTok.line,
      code: 'UNSUPPORTED_STYLE_FIELD',
      message: `Could not evaluate ImVec2 value for style.${fieldTok.value}.`,
    });
    return { matched: true, fieldsAdded: 0, colorsAdded: 0 };
  }

  warnings.push({
    line: fieldTok.line,
    code: 'UNSUPPORTED_STYLE_FIELD',
    message: `Unsupported ImGuiStyle field "style.${fieldTok.value}" ignored during style import.`,
  });
  return { matched: true, fieldsAdded: 0, colorsAdded: 0 };
}
