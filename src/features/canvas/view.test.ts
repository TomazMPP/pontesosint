import { describe, expect, it } from "vitest";
import { elkLayout } from "@/lib/elk";
import { DEFAULT_FILTERS, type CanvasFilters } from "@/domain/canvas";
import { layoutCanvas } from "@/domain/canvas-layout";
import type { EntityType, Relation, Status } from "@/domain/model";
import type { Canvas, CanvasData, CanvasNodeView } from "@/repo/canvas";
import {
  buildView,
  entityNames,
  mergeEdges,
  mergeNodes,
  movesNodes,
  NO_MARKS,
  nodeTitle,
  nodeTitleParts,
  type FlowEdge,
  type RelationFlowEdge,
} from "./view";

const AT = "2026-12-02T12:00:00Z";

const canvas: Canvas = {
  id: "c",
  investigation_id: "inv",
  name: "Canvas",
  description: null,
  viewport_x: 0,
  viewport_y: 0,
  zoom: 1,
  version: 0,
  settings: {},
  created_at: AT,
  updated_at: AT,
  deleted_at: null,
};

function base(id: string, extra: Partial<CanvasNodeView>): CanvasNodeView {
  return {
    id,
    canvas_id: "c",
    kind: "entity",
    ref_id: null,
    parent_id: null,
    label: null,
    x: 0,
    y: 0,
    w: null,
    h: null,
    pinned: false,
    collapsed: false,
    style: {},
    z: 0,
    added_by: "user",
    created_at: AT,
    updated_at: AT,
    entity: null,
    evidence: null,
    note: null,
    ...extra,
  };
}

/** Node `n-<id>` for the entity `<id>`. */
function person(id: string, extra: Partial<CanvasNodeView> = {}, type: EntityType = "person"): CanvasNodeView {
  return base(`n-${id}`, {
    ref_id: id,
    entity: {
      type,
      label: id.toUpperCase(),
      data: {},
      origin: "user",
      review_state: "accepted",
      deleted_at: null,
      member: true,
      neighbors: 0,
    },
    ...extra,
  });
}

function relation(id: string, source: string, target: string, extra: Partial<Relation> = {}): Relation {
  return {
    id,
    source_id: source,
    target_id: target,
    type: "owns_account",
    qualifiers: {},
    status: "claim",
    confidence: null,
    review_state: "accepted",
    ...extra,
  } as Relation;
}

function data(extra: Partial<CanvasData>, filters: Partial<CanvasFilters> = {}): CanvasData {
  return {
    canvas,
    filters: { ...DEFAULT_FILTERS, ...filters },
    nodes: [],
    relations: [],
    hidden: [],
    hiddenRelationIds: [],
    links: [],
    annotations: [],
    ...extra,
  };
}

const relationEdges = (edges: FlowEdge[]) => edges.filter((e): e is RelationFlowEdge => e.type === "relation");

describe("nodes", () => {
  it("says the kind, the name, the relations and the review state", () => {
    const pending = person("ana");
    pending.entity!.review_state = "pending";
    const { nodes } = buildView(
      data({ nodes: [pending, person("beto")], relations: [relation("r1", "ana", "beto")] }),
    );
    expect(nodes[0].ariaLabel).toBe("Pessoa: ANA, 1 relação, aguardando revisão");
    expect(nodes[1].ariaLabel).toBe("Pessoa: BETO, 1 relação");
  });

  it("names an account with its platform, so two equal handles read apart", () => {
    const account = (id: string, platform: string) => {
      const n = person(id, {}, "account");
      n.entity = { ...n.entity!, label: "@ana_exemplo", data: { platform } };
      return n;
    };
    const [gh, rd] = [account("gh", "github"), account("rd", "reddit")];
    expect([nodeTitle(gh), nodeTitle(rd)]).toEqual(["@ana_exemplo (GitHub)", "@ana_exemplo (Reddit)"]);
    expect(nodeTitle(person("ana"))).toBe("ANA");

    const all = data({ nodes: [gh, rd, person("ana")], relations: [relation("r1", "ana", "rd")] });
    expect(entityNames(all)("rd")).toBe("@ana_exemplo (Reddit)");
    const { nodes, edges } = buildView(all);
    expect(nodes[1].ariaLabel).toBe("Conta: @ana_exemplo (Reddit), 1 relação");
    expect(edges[0].ariaLabel).toBe("ANA possui a conta @ana_exemplo (Reddit), Alegação");
  });

  it("keeps the platform of an account apart, so a long handle never cuts it off", () => {
    const account = (label: string, platform?: string) => {
      const n = person("a", {}, "account");
      n.entity = { ...n.entity!, label, data: platform ? { platform } : {} };
      return n;
    };
    expect(nodeTitleParts(account("@ana_exemplo_muito_longa", "github"))).toEqual(["@ana_exemplo_muito_longa", "(GitHub)"]);
    expect(nodeTitleParts(account("ana no GitHub", "github"))).toEqual(["ana no GitHub", null]);
    expect(nodeTitleParts(account("@ana"))).toEqual(["@ana", null]);
    expect(nodeTitleParts(person("ana"))).toEqual(["ANA", null]);
  });

  it("hides the children of a collapsed group and shows how many there are", () => {
    const group = base("g", { kind: "group", label: "Família", collapsed: true, w: 320, h: 200 });
    const { nodes } = buildView(data({ nodes: [group, person("ana", { parent_id: "g" })] }));
    expect(nodes[0]).toMatchObject({ type: "cluster", width: 200, height: 44, ariaLabel: "Grupo: Família, 1 item, recolhido" });
    expect(nodes[1]).toMatchObject({ parentId: "g", hidden: true });
  });

  it("dims or hides what the filters leave out", () => {
    const nodes = [person("ana"), person("conta", {}, "account")];
    const relations = [relation("r1", "ana", "conta")];
    const dim = buildView(data({ nodes, relations }, { entityTypes: ["person"] }));
    expect(dim.nodes.map((n) => [n.hidden, n.data.dim])).toEqual([[false, false], [false, true]]);
    expect(relationEdges(dim.edges)[0].data!.dim).toBe(true);
    const hide = buildView(data({ nodes, relations }, { entityTypes: ["person"], mode: "hide" }));
    expect(hide.nodes.map((n) => n.hidden)).toEqual([false, true]);
    expect(hide.edges).toEqual([]);
  });
});

describe("edges", () => {
  const nodes = [person("ana"), person("beto")];

  it("says the sentence, the status and the confidence", () => {
    const { edges } = buildView(
      data({ nodes, relations: [relation("r1", "ana", "beto", { type: "associated_with", status: "hypothesis", confidence: 65 })] }),
    );
    expect(edges[0].ariaLabel).toBe("ANA está associado a BETO, Hipótese, confiança 65%");
  });

  it("draws an arrow only when the relation has a direction", () => {
    const arrow = (...relations: Relation[]) => relationEdges(buildView(data({ nodes, relations })).edges)[0].data!.arrow;
    expect(arrow(relation("r1", "ana", "beto"))).toBe(true);
    expect(arrow(relation("r1", "ana", "beto", { type: "knows" }))).toBe(false);
    expect(arrow(relation("r1", "ana", "beto"), relation("r2", "beto", "ana"))).toBe(false);
  });

  it("bundles the relations of a pair and draws the weakest status", () => {
    const { edges } = buildView(
      data({
        nodes,
        relations: [
          relation("r1", "ana", "beto", { status: "fact" }),
          relation("r2", "beto", "ana", { status: "inference", review_state: "pending" }),
        ],
      }),
    );
    expect(edges).toHaveLength(1);
    expect(edges[0].ariaLabel).toBe("2 relações entre ANA e BETO");
    expect(edges[0].data).toMatchObject({ status: "inference" satisfies Status, pending: false });
  });

  it("ties the edges of a collapsed group to the group and drops the inner ones", () => {
    const group = base("g", { kind: "group", label: "Família", collapsed: true });
    const view = buildView(
      data({
        nodes: [group, person("ana", { parent_id: "g" }), person("beto", { parent_id: "g" }), person("caio")],
        relations: [relation("r1", "ana", "beto"), relation("r2", "ana", "caio"), relation("r3", "beto", "caio")],
      }),
    );
    expect(view.edges).toHaveLength(1);
    expect(view.edges[0]).toMatchObject({ source: "g", target: "n-caio" });
    expect(relationEdges(view.edges)[0].data!.relations.map((r) => r.id)).toEqual(["r2", "r3"]);
  });

  it("keeps links and annotations apart from relations", () => {
    const { edges } = buildView(
      data({
        nodes: [...nodes, base("n-note", { kind: "note", ref_id: "note" })],
        links: [{ kind: "note", from_node: "n-note", to_node: "n-ana" }],
        annotations: [
          {
            id: "an",
            canvas_id: "c",
            from_node: "n-ana",
            to_node: "n-beto",
            label: "conferir",
            style: {},
            created_by: "user",
            created_at: AT,
            updated_at: AT,
          },
        ],
      }),
    );
    expect(edges.map((e) => [e.type, e.ariaLabel, e.selectable])).toEqual([
      ["link", "Nota ligada à entidade", false],
      ["annotation", "Anotação: conferir", false],
    ]);
  });
});

describe("new data over the screen", () => {
  const before = data({ nodes: [person("ana"), person("beto")], relations: [relation("r1", "ana", "beto")] });

  it("keeps the selection and the data of what did not change", () => {
    const shown = buildView(before);
    const nodes = shown.nodes.map((n) => ({ ...n, selected: true }));
    const edges = shown.edges.map((e) => ({ ...e, selected: true }));
    const next = buildView({ ...before, nodes: [before.nodes[0], person("beto", { pinned: true })] });
    const mergedNodes = mergeNodes(nodes, next.nodes, () => false);
    expect(mergedNodes.map((n) => n.selected)).toEqual([true, true]);
    expect(mergedNodes[0].data).toBe(nodes[0].data);
    expect(mergedNodes[1].data).not.toBe(nodes[1].data);
    const mergedEdges = mergeEdges(edges, next.edges);
    expect(mergedEdges[0].selected).toBe(true);
    expect(mergedEdges[0].data).toBe(edges[0].data);
  });

  it("gives back the same lists when nothing changed", () => {
    const shown = buildView(before);
    const next = buildView({ ...before });
    expect(mergeNodes(shown.nodes, next.nodes, () => false)).toBe(shown.nodes);
    expect(mergeEdges(shown.edges, next.edges)).toBe(shown.edges);
  });

  it("does not pull back what is still being moved", () => {
    const shown = buildView(before).nodes.map((n) => ({ ...n, position: { x: 50, y: 50 } }));
    const merged = mergeNodes(shown, buildView(before).nodes, (id) => id === "n-ana");
    expect(merged.map((n) => n.position)).toEqual([{ x: 50, y: 50 }, { x: 0, y: 0 }]);
  });
});

describe("movesNodes", () => {
  const shown = buildView(data({ nodes: [person("ana")] })).nodes;
  const at = (extra: Partial<CanvasNodeView>) => buildView(data({ nodes: [person("ana", extra)] })).nodes;

  it("sees a layout, but not rounding, a drag nor a change of group", () => {
    expect(movesNodes(shown, at({ x: 300 }), () => false)).toBe(true);
    expect(movesNodes(shown, at({ x: 0.6 }), () => false)).toBe(false);
    expect(movesNodes(shown, at({ x: 300 }), () => true)).toBe(false);
    expect(movesNodes(shown, at({ x: 300, parent_id: "g" }), () => false)).toBe(false);
  });
});

/** The pure work of the 300 node target. Frame rate is not measured here. */
describe("300 nodes and 450 relations", () => {
  const people = Array.from({ length: 300 }, (_, i) => person(`p${i}`, { x: (i % 20) * 260, y: Math.floor(i / 20) * 120 }));
  const relations = Array.from({ length: 450 }, (_, i) => relation(`r${i}`, `p${i % 300}`, `p${(i * 7 + 1) % 300}`));
  const big = data({ nodes: people, relations });
  const ms = async (work: () => unknown) => {
    const start = performance.now();
    await work();
    return performance.now() - start;
  };

  it("builds and merges the view within a frame or two", async () => {
    const shown = buildView(big);
    buildView(big, NO_MARKS);
    const build = await ms(() => buildView(big));
    const merge = await ms(() => {
      const next = buildView({ ...big, nodes: [...people.slice(1), { ...people[0], pinned: true }] });
      mergeNodes(shown.nodes, next.nodes, () => false);
      mergeEdges(shown.edges, next.edges);
    });
    console.info(`canvas: build ${build.toFixed(1)} ms, build and merge ${merge.toFixed(1)} ms`);
    // Loose on purpose: the suite runs in parallel with everything else.
    expect(build).toBeLessThan(250);
    expect(merge).toBeLessThan(250);
  });

  it("lays everything out in one run of the engine", { timeout: 30_000 }, async () => {
    const edges = relations.map((r) => ({ from: `n-${r.source_id}`, to: `n-${r.target_id}` }));
    let moved = 0;
    const time = await ms(async () => {
      const input = { algorithm: "stress" as const, scope: { kind: "unpinned" as const }, nodes: people, edges };
      moved = (await layoutCanvas(input, elkLayout)).length;
    });
    console.info(`canvas: stress layout ${time.toFixed(0)} ms, ${moved} nodes moved`);
    expect(moved).toBeGreaterThan(290);
  });
});
