import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

// Execute the real component handlers, substituting only the React runtime,
// visual components and browser I/O. No network or fixture server is needed.
const compile = (file) => new Function("module", "exports", "require", "window", "fetch", "setTimeout", "clearTimeout", ts.transpileModule(
  readFileSync(new URL(file, import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true } },
).outputText);

const favoriteSource = compile("../src/components/FavoriteToggle.tsx");
const deckSource = compile("../src/components/case/SwipeDeck.tsx");
const pet = { id: 14, pet_name: "Ириска", adoption_count: 2 };
const createElement = (type, props) => ({ type, props });
const movement = { stop() {}, jump() {} };
function fixture({ blocked = false } = {}) {
  const data = new Map();
  const requests = [];
  const events = [];
  const window = {
    localStorage: {
      getItem: key => { if (blocked) throw new Error("Blocked"); return data.get(key) ?? null; },
      setItem: (key, value) => { if (blocked) throw new Error("Blocked"); data.set(key, value); },
    },
    dispatchEvent: (event) => { events.push(event.type); },
  };
  const browserFetch = async (...args) => {
    requests.push(args);
    return { ok: true, json: async () => ({ adoption_count: 3 }) };
  };
  const react = {
    useState: (initial) => [initial, () => {}],
    useRef: current => ({ current }),
    useEffect: () => {},
    useCallback: fn => fn,
  };
  const modules = {
    react,
    "react/jsx-runtime": { jsx: createElement, jsxs: createElement, Fragment: "Fragment" },
    "next/link": { default: "Link", __esModule: true },
    "next/navigation": { useRouter: () => ({ push() {} }), usePathname: () => "/case/14" },
    "@phosphor-icons/react": new Proxy({}, { get: (_, name) => name }),
    "motion/react": {
      motion: { div: "motion.div", span: "motion.span" }, useMotionValue: () => movement,
      useTransform: () => 0, useReducedMotion: () => true, animate: async () => {},
    },
    "./PetCard": { PetCard: "PetCard" },
    "../Motion": { spring: {} },
  };
  function load(compiled) {
    const mod = { exports: {} };
    compiled(mod, mod.exports, name => {
      assert.ok(Object.hasOwn(modules, name), "Unexpected import: " + name);
      return modules[name];
    }, window, browserFetch, () => 1, () => {});
    return mod.exports;
  }
  const favorites = load(favoriteSource);
  modules["../FavoriteToggle"] = favorites;
  const { SwipeDeck } = load(deckSource);
  const renderDeck = () => SwipeDeck({ cases: [pet], onAdopted() {}, onSwitchToGrid() {} });
  return { favorites, events, requests, renderDeck, reloadFavorites: () => load(favoriteSource) };
}

function descendants(tree) {
  if (!tree || typeof tree !== "object") return [];
  if (Array.isArray(tree)) return tree.flatMap(descendants);
  return [tree, ...descendants(tree.props?.children)];
}
function drag(deck, offset) {
  const card = descendants(deck).find(node => node.props?.drag === "x");
  assert.ok(card);
  card.props.onDragEnd(null, { offset: { x: offset }, velocity: { x: 0 } });
}
function button(tree, text) {
  const node = descendants(tree).find(node => node.type === "button" &&
    (typeof node.props?.children === "string" ? node.props.children === text : Array.isArray(node.props?.children) && node.props.children.includes(text)));
  assert.ok(node, "Missing button: " + text);
  return node;
}

test("a right swipe saves to the favorites store instead of submitting an adoption", async () => {
  const f = fixture();
  drag(f.renderDeck(), 120);
  assert.deepEqual(f.reloadFavorites().readFavoriteIds(), { available: true, ids: ["14"] });
  assert.deepEqual(f.requests, []);
  assert.deepEqual(f.events, [f.favorites.FAVORITES_CHANGE_EVENT]);
  assert.equal(pet.adoption_count, 2);
});

test("the heart saves once; a left swipe never toggles an existing favorite", () => {
  const f = fixture();
  button(f.renderDeck(), "В избранное").props.onClick();
  drag(f.renderDeck(), 120);
  drag(f.renderDeck(), -120);
  assert.deepEqual(f.reloadFavorites().readFavoriteIds().ids, ["14"]);
  assert.deepEqual(f.events, [f.favorites.FAVORITES_CHANGE_EVENT]);
  assert.deepEqual(f.requests, []);
});

test("skipping an unsaved pet does not save it", () => {
  const f = fixture();
  drag(f.renderDeck(), -120);
  assert.deepEqual(f.reloadFavorites().readFavoriteIds().ids, []);
  assert.deepEqual(f.requests, []);
});

test("unfavorite from the case still clears the value created by the deck", () => {
  const f = fixture();
  drag(f.renderDeck(), 120);
  const toggle = descendants(f.reloadFavorites().FavoriteToggle()).find(node =>
    node.type === "button" && typeof node.props?.onClick === "function");
  assert.ok(toggle);
  toggle.props.onClick();
  assert.deepEqual(f.reloadFavorites().readFavoriteIds().ids, []);
});

test("blocked storage never submits an adoption", () => {
  const f = fixture({ blocked: true });
  drag(f.renderDeck(), 120);
  assert.deepEqual(f.reloadFavorites().readFavoriteIds(), { available: false, ids: [] });
  assert.deepEqual(f.requests, []);
});
