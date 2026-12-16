import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import {
  boldTransform,
  codeTransform,
  continueList,
  cycleHeading,
  italicTransform,
  strikethroughTransform,
  toggleChecklist,
  wikilinkTransform,
  type Transform,
} from "./editorTransforms.js";

function stateWith(doc: string, anchor = 0, head = anchor): EditorState {
  return EditorState.create({ doc, selection: { anchor, head } });
}

function apply(state: EditorState, transform: Transform): EditorState {
  const result = transform(state);
  if (!result) return state;
  return state.update(result.transaction).state;
}

describe("wrapSelection (bold/italic/code/strikethrough)", () => {
  it("wraps a selection", () => {
    const state = stateWith("make this bold", 5, 9); // "this"
    const next = apply(state, boldTransform);
    expect(next.doc.toString()).toBe("make **this** bold");
    expect(next.selection.main.anchor).toBe(7);
    expect(next.selection.main.head).toBe(11);
  });

  it("inserts an empty pair and places the cursor between", () => {
    const state = stateWith("text", 4);
    const next = apply(state, boldTransform);
    expect(next.doc.toString()).toBe("text****");
    expect(next.selection.main.anchor).toBe(6);
  });

  it("unwraps an already-wrapped selection", () => {
    const state = stateWith("**bold**", 0, 8); // whole marked region selected
    const next = apply(state, boldTransform);
    expect(next.doc.toString()).toBe("bold");
  });

  it("unwraps a collapsed cursor inside a pair", () => {
    const state = stateWith("a**b**c", 3); // cursor just inside the opening marker
    const next = apply(state, boldTransform);
    expect(next.doc.toString()).toBe("abc");
    expect(next.selection.main.anchor).toBe(1);
    expect(next.selection.main.head).toBe(2);
  });

  it("italic and code and strikethrough use their markers", () => {
    const s1 = apply(stateWith("ab", 0, 2), italicTransform);
    expect(s1.doc.toString()).toBe("*ab*");
    const s2 = apply(stateWith("ab", 0, 2), codeTransform);
    expect(s2.doc.toString()).toBe("`ab`");
    const s3 = apply(stateWith("ab", 0, 2), strikethroughTransform);
    expect(s3.doc.toString()).toBe("~~ab~~");
  });
});

describe("cycleHeading", () => {
  it("turns a plain line into h1", () => {
    const next = apply(stateWith("Title", 5), cycleHeading);
    expect(next.doc.toString()).toBe("# Title");
  });

  it("raises heading levels", () => {
    const next = apply(stateWith("## Two", 5), cycleHeading);
    expect(next.doc.toString()).toBe("### Two");
  });

  it("removes markers at h6", () => {
    const next = apply(stateWith("###### Six", 5), cycleHeading);
    expect(next.doc.toString()).toBe("Six");
  });

  it("only affects the cursor line", () => {
    const next = apply(stateWith("first\nsecond", 6), cycleHeading);
    expect(next.doc.toString()).toBe("first\n# second");
  });
});

describe("toggleChecklist", () => {
  it("checks an unchecked item", () => {
    const next = apply(stateWith("- [ ] task", 3), toggleChecklist);
    expect(next.doc.toString()).toBe("- [x] task");
  });

  it("unchecks a checked item", () => {
    const next = apply(stateWith("- [x] task", 3), toggleChecklist);
    expect(next.doc.toString()).toBe("- [ ] task");
  });

  it("converts a plain line to an unchecked item", () => {
    const next = apply(stateWith("buy milk", 3), toggleChecklist);
    expect(next.doc.toString()).toBe("- [ ] buy milk");
  });

  it("converts a list item to a checklist item", () => {
    const next = apply(stateWith("* item", 3), toggleChecklist);
    expect(next.doc.toString()).toBe("* [ ] item");
  });
});

describe("continueList", () => {
  it("continues a dash list item", () => {
    const state = stateWith("- first", 7); // cursor at line end
    const next = apply(state, continueList);
    expect(next.doc.toString()).toBe("- first\n- ");
    expect(next.selection.main.anchor).toBe(10);
  });

  it("continues nested indentation", () => {
    const state = stateWith("- a\n  - b", 9);
    const next = apply(state, continueList);
    expect(next.doc.toString()).toBe("- a\n  - b\n  - ");
  });

  it("increments ordered lists", () => {
    const state = stateWith("3. third", 8);
    const next = apply(state, continueList);
    expect(next.doc.toString()).toBe("3. third\n4. ");
  });

  it("exits the list on an empty item", () => {
    const state = stateWith("- ", 2);
    const next = apply(state, continueList);
    expect(next.doc.toString()).toBe("");
  });

  it("does nothing outside list context", () => {
    const state = stateWith("plain text", 5);
    expect(continueList(state)).toBeNull();
  });

  it("does nothing when the cursor is mid-line", () => {
    const state = stateWith("- first", 3);
    expect(continueList(state)).toBeNull();
  });

  it("does nothing with a selection", () => {
    const state = stateWith("- first", 0, 3);
    expect(continueList(state)).toBeNull();
  });
});

describe("wikilinkTransform", () => {
  it("wraps the selection as a wikilink", () => {
    const next = apply(stateWith("Some Note here", 5, 9), wikilinkTransform);
    expect(next.doc.toString()).toBe("Some [[Note]] here");
  });

  it("does nothing for empty selections", () => {
    const state = stateWith("text", 2);
    expect(wikilinkTransform(state)).toBeNull();
  });
});
