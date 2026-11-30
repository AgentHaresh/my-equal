// Unit tests for reading the phone model's answer (app/native.ts, firstJson): small models wrap their JSON.
//   node --test tests/unit
import { test } from "node:test";
import assert from "node:assert/strict";
import { firstJson } from "../../app/native.ts";

test("a plain JSON answer comes back as it is", () => {
  assert.equal(firstJson('{"fact":"dinner","when":null}'), '{"fact":"dinner","when":null}');
});

test("code fences and words around it are dropped", () => {
  assert.equal(firstJson('Sure! Here it is:\n```json\n{"a":1}\n```\nHope that helps.'), '{"a":1}');
});

test("nested objects and braces inside strings are kept whole", () => {
  const json = '{"tone":{"mood":"ok","note":"said } and { in text"},"list":[{"x":"\\"q\\""}]}';
  assert.equal(firstJson(`answer: ${json} trailing {`), json);
  assert.deepEqual(JSON.parse(firstJson(json)).tone.note, "said } and { in text");
});

test("no object, or one cut off, gives an empty answer", () => {
  assert.equal(firstJson("I cannot help with that."), "");
  assert.equal(firstJson('{"fact":"dinner at'), "");
});
