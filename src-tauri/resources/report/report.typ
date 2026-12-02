// The report as PDF. Every value comes from report.json as a string and is
// shown as text: nothing here evaluates markup that came from the database.
#let data = json("report.json")

#let sans = "Inter"
#let muted = luma(90)
#let hairline = 0.5pt + luma(200)

#set document(title: data.title)
#set text(font: "Source Serif 4", lang: "pt", region: "BR", size: 10.5pt)
#set par(leading: 0.7em, spacing: 1em)
#show raw: set text(font: sans, size: 9pt)
#show link: set text(fill: rgb("#23409a"))
#show heading: set text(font: sans, weight: 600)
#show heading: set block(above: 1.6em, below: 0.9em)
#show heading.where(level: 1): set text(size: 15pt, tracking: -0.01em)
#show heading.where(level: 1): set block(above: 2em, below: 1em)
#show heading.where(level: 2): set text(size: 11.5pt)
#show footnote.entry: set text(size: 8.5pt)
#set table(stroke: (x, y) => (bottom: hairline), inset: (x: 4pt, y: 5pt), align: left)
#show table.cell: set text(size: 8.5pt)
#show table.cell: set par(leading: 0.55em, justify: false)

// Runs without spaces may break anywhere, instead of leaving the page. Slashes
// stay out so that Typst breaks addresses where it already knows how to.
#let breakable(it) = it.text.clusters().join(sym.zws)
#show regex("[^\s/]{70,}"): breakable
#show table.cell: it => {
  show regex("[^\s/]{20,}"): breakable
  it
}

#set page(
  paper: "a4",
  margin: (x: 2.4cm, top: 2.6cm, bottom: 2.4cm),
  header: {
    set text(font: sans, size: 8pt, fill: muted)
    if data.draft { text(fill: rgb("#8a1f11"), weight: 600, "RASCUNHO") }
    h(1fr)
    if data.tlp != none { text(weight: 600, data.tlp) }
  },
  footer: {
    set text(font: sans, size: 8pt, fill: muted)
    "Relatório " + data.reportId + if data.draft { ", rascunho" } else { ", versão " + str(data.version) }
    h(1fr)
    context counter(page).display("1 / 1", both: true)
  },
)

// ------------------------------------------------------------------ text

// "2026-12-02T10:05:59.000Z" as "02/12/2026 10:05 UTC".
#let moment(iso) = (
  iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4) + " " + iso.slice(11, 16) + " UTC"
)

#let hatch = tiling(size: (2pt, 2pt), line(start: (0pt, 2pt), end: (2pt, 0pt), stroke: 0.4pt + muted))
#let shapes = (
  fact: (fill: black, stroke: 0.6pt + black),
  claim: (stroke: 0.6pt + black),
  inference: (stroke: (paint: black, thickness: 0.6pt, dash: (1.2pt, 0.8pt))),
  hypothesis: (fill: hatch, stroke: 0.4pt + muted),
)
#let labels = (fact: "Fato", claim: "Alegação", inference: "Inferência", hypothesis: "Hipótese")
#let status(key) = box({
  pdf.artifact(box(width: 0.6em, height: 0.6em, ..shapes.at(key)))
  h(0.3em)
  text(font: sans, size: 0.85em, labels.at(key))
})

#let ref-mark(node) = {
  link(label("fonte-" + str(node.n)), "[E-" + str(node.n) + "]")
  if node.first { footnote(data.sources.at(node.n - 1).footnote) }
  if node.locator != none { " (" + node.locator + ")" }
}

#let marks = (bold: strong, italic: emph, strike: strike, underline: underline, code: raw)
#let text-run(node) = {
  let body = if "code" in node.marks { raw(node.text) } else { text(node.text) }
  for mark in node.marks {
    if mark != "code" { body = marks.at(mark)(body) }
  }
  if node.href == none { body } else if node.href == node.text { link(node.href) } else {
    body + " (" + link(node.href) + ")"
  }
}

#let inline(node) = {
  if node.type == "text" { text-run(node) } else if node.type == "ref" { ref-mark(node) } else if (
    node.type == "status"
  ) { status(node.status) } else { linebreak() }
}
#let inlines(nodes) = nodes.map(inline).join(default: [])

// ------------------------------------------------------------------ blocks

#let show-table(node) = table(
  columns: node.widths.map(w => w * 1fr),
  table.header(..node.headers.map(h => text(font: sans, weight: 600, h))),
  ..node.rows.map(row => row.map(inlines)).flatten(),
)

#let show-image(node) = figure(
  image(node.sha256 + ".png", alt: node.alt),
  caption: if node.caption == "" { none } else { node.caption },
  numbering: none,
  supplement: none,
  outlined: false,
)

#let show-judgment(node) = block(width: 100%, stroke: hairline, radius: 4pt, inset: 10pt, {
  par(strong(node.lead) + " " + inlines(node.inlines))
  par(text(size: 9pt, "Confiança: " + node.confidence + ". Base: " + inlines(node.basis) + "."))
})

#let show-block(node) = {
  let all(nodes) = nodes.map(show-block).join(default: [])
  if node.type == "paragraph" { par(inlines(node.inlines)) } else if node.type == "heading" {
    // Level 1 belongs to the sections.
    heading(level: node.level + 1, outlined: false, inlines(node.inlines))
  } else if node.type == "list" {
    let items = node.items.map(all)
    if node.ordered { enum(start: node.start, ..items) } else { list(..items) }
  } else if node.type == "quote" {
    block(width: 100%, inset: (left: 10pt), stroke: (left: 2pt + luma(200)), all(node.blocks))
  } else if node.type == "code" { raw(node.text, block: true) } else if node.type == "rule" {
    line(length: 100%, stroke: hairline)
  } else if node.type == "judgment" { show-judgment(node) } else if node.type == "image" {
    show-image(node)
  } else { show-table(node) }
}

#let fields(rows) = grid(
  columns: (3cm, 1fr),
  row-gutter: 0.6em,
  ..rows
    .map(row => (text(font: sans, size: 8.5pt, fill: muted, row.label), text(size: 9.5pt, row.value)))
    .flatten(),
)

// ------------------------------------------------------------------ report

#title()
#fields((
  (label: "Investigação", value: data.investigation),
  (label: "Relatório", value: data.reportId),
  (label: "Versão", value: if data.draft { "rascunho" } else { str(data.version) }),
  (label: "Data", value: moment(data.date)),
  ..if data.authorLabel != none { ((label: "Autoria", value: data.authorLabel),) },
  ..if data.tlp != none { ((label: "Marcação", value: data.tlp),) },
))

#for section in data.sections.filter(s => s.key == "cover") { section.blocks.map(show-block).join() }

#outline(title: "Sumário", depth: 1)

#for section in data.sections.filter(s => s.key != "cover") {
  heading(level: 1, (if section.number == none { "" } else { str(section.number) + ". " }) + section.title)
  section.blocks.map(show-block).join()
}

#heading(level: 1, "Apêndice: fontes")
#if data.sources.len() == 0 { "Nenhuma fonte citada." }
#for source in data.sources [
  #heading(level: 2, outlined: false, "[E-" + str(source.n) + "] " + source.title) #label("fonte-" + str(source.n))
  #fields(source.fields.map(f => (label: f.label, value: inlines(f.value))))
]

#if data.attributions.len() > 0 { heading(level: 1, "Atribuições") }
#for attribution in data.attributions {
  heading(level: 2, outlined: false, attribution.title)
  par(attribution.lines.map(l => text(l)).join(linebreak()))
}
