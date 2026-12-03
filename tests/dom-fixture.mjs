// Narrow, dependency-free DOM interface fixture for options-page event unit tests.
// It loads the actual HTML controls and executes actual compiled ui.js handlers.
// This is not a browser engine and does not claim layout/rendering coverage.
class FixtureEvent {
  constructor(type, options = {}) { this.type = type; this.bubbles = Boolean(options.bubbles); this.cancelable = Boolean(options.cancelable); this.defaultPrevented = false; }
  preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
}
class FixtureOption {
  constructor(text, value) { this.textContent = text; this.value = value; }
}
class FixtureElement {
  constructor(tag, attributes = {}) {
    this.tagName = tag.toUpperCase(); this.attributes = attributes; this.id = attributes.id ?? '';
    this.children = []; this.parentElement = null; this.listeners = new Map(); this.dataset = {};
    this.options = []; this.valueSlot = null; this.textContent = '';
    this.checked = Object.hasOwn(attributes, 'checked'); this.disabled = Object.hasOwn(attributes, 'disabled');
    this.required = Object.hasOwn(attributes, 'required'); this.type = attributes.type ?? (tag === 'button' ? 'submit' : 'text');
    for (const [name, value] of Object.entries(attributes)) if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value;
  }
  get value() {
    if (this.tagName === 'SELECT') return this.valueSlot === null ? this.options[0]?.value ?? '' : this.valueSlot;
    return this.valueSlot ?? this.attributes.value ?? '';
  }
  set value(value) { this.valueSlot = this.tagName === 'SELECT' && !this.options.some(o => o.value === value) ? '' : String(value); }
  get selectedOptions() { return this.options.filter(o => o.value === this.value).slice(0, 1); }
  add(option) { this.options.push(option); }
  replaceChildren(...children) { this.children = children; this.options = []; this.valueSlot = null; }
  append(...children) { for (const child of children) { child.parentElement = this; this.children.push(child); } }
  focus() { this.focused = true; }
  select() { this.selected = true; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(type, callback, options) {
    const items = this.listeners.get(type) ?? []; items.push({ callback, capture: options === true || options?.capture === true }); this.listeners.set(type, items);
  }
  dispatchEvent(event) {
    event.target = this;
    const ancestors = []; let parent = this.parentElement;
    while (parent) { ancestors.push(parent); parent = parent.parentElement; }
    const invoke = (element, capture) => {
      event.currentTarget = element;
      for (const item of element.listeners.get(event.type) ?? []) if (item.capture === capture) item.callback(event);
    };
    for (const ancestor of [...ancestors].reverse()) invoke(ancestor, true);
    invoke(this, true); invoke(this, false);
    if (event.bubbles) for (const ancestor of ancestors) invoke(ancestor, false);
    return !event.defaultPrevented;
  }
  descendants() { return this.children.flatMap(child => [child, ...child.descendants()]); }
  click() {
    if (this.disabled) return;
    if (!this.dispatchEvent(new FixtureEvent('click', { bubbles: true, cancelable: true }))) return;
    if (this.tagName !== 'BUTTON' || this.type !== 'submit') return;
    let form = this.parentElement;
    while (form && form.tagName !== 'FORM') form = form.parentElement;
    if (!form) return;
    const invalid = form.descendants().filter(field => {
      if (field.disabled || !['INPUT', 'SELECT'].includes(field.tagName)) return false;
      if (field.required && !field.value) return true;
      if (field.type === 'number' && field.value) {
        const value = Number(field.value);
        return !Number.isFinite(value) || Object.hasOwn(field.attributes, 'min') && value < Number(field.attributes.min) || Object.hasOwn(field.attributes, 'max') && value > Number(field.attributes.max);
      }
      if (field.type === 'url' && field.value) { try { new URL(field.value); } catch { return true; } }
      return false;
    });
    for (const field of invalid) field.dispatchEvent(new FixtureEvent('invalid', { cancelable: true }));
    if (!invalid.length) form.dispatchEvent(new FixtureEvent('submit', { bubbles: true, cancelable: true }));
  }
}
export class DomFixture {
  constructor(html, { url }) {
    const ids = new Map(), all = [], stack = [];
    const document = { body: null, getElementById: id => ids.get(id) ?? null,
      createElement: tag => new FixtureElement(tag), createDocumentFragment: () => new FixtureElement('fragment'),
      querySelectorAll: selector => { const attribute = selector.match(/^\[([^\]]+)\]$/)?.[1]; return attribute ? all.filter(e => Object.hasOwn(e.attributes, attribute)) : []; } };
    const voidTags = new Set(['meta', 'link', 'input', 'br', 'hr', 'img']);
    for (const match of html.matchAll(/<(\/?)([a-z][a-z0-9-]*)([^>]*)>/gi)) {
      const [, closing, rawTag, tail] = match, tag = rawTag.toLowerCase();
      if (closing) { if (stack.at(-1)?.tagName === tag.toUpperCase()) stack.pop(); continue; }
      const attributes = {};
      for (const attr of tail.matchAll(/([a-z_][\w:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/gi)) attributes[attr[1]] = attr[2] ?? attr[3] ?? attr[4] ?? '';
      const element = new FixtureElement(tag, attributes); all.push(element);
      if (element.id) ids.set(element.id, element);
      if (tag === 'body') document.body = element;
      if (stack.length) { element.parentElement = stack.at(-1); stack.at(-1).children.push(element); }
      if (!voidTags.has(tag)) stack.push(element);
    }
    this.window = { document, location: new URL(url), Option: FixtureOption, Event: FixtureEvent, close() {} };
  }
}
