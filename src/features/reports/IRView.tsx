/** The resolved report on screen: the same content the exporters write. */
import { useEffect, useState, type ReactNode } from "react";
import { StatusBadge } from "@/components/domain/status";
import { blobUrl } from "@/lib/ipc";
import type { IRBlock, IRInline, IRTable, TextMark } from "@/domain/report/ir";
import { cn } from "@/lib/utils";
import { openLink } from "@/lib/open-link";

const MARK_CLASS: Record<TextMark, string> = {
  bold: "font-semibold",
  italic: "italic",
  strike: "line-through",
  underline: "underline",
  code: "rounded-sm bg-sunken px-1 font-mono text-xs",
};

function Inline({ node }: { node: IRInline }) {
  switch (node.type) {
    case "break":
      return <br />;
    case "status":
      return <StatusBadge status={node.status} className="align-middle" />;
    case "ref":
      return (
        <span className="tabular text-muted-foreground">
          [E-{node.n}
          {node.locator && `, ${node.locator}`}]
        </span>
      );
    case "text": {
      const className = node.marks.map((m) => MARK_CLASS[m]).join(" ");
      const { href } = node;
      if (!href) return <span className={className}>{node.text}</span>;
      return (
        <a
          href={href}
          rel="noopener noreferrer nofollow"
          className={cn("underline decoration-border-strong underline-offset-2", className)}
          onClick={(e) => {
            e.preventDefault();
            void openLink(href);
          }}
        >
          {node.text}
        </a>
      );
    }
  }
}

export function Inlines({ nodes }: { nodes: IRInline[] }) {
  return nodes.map((node, i) => <Inline key={i} node={node} />);
}

function Table({ table }: { table: IRTable }) {
  const total = table.widths.reduce((sum, w) => sum + w, 0);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-120 table-fixed border-collapse text-xs">
        <colgroup>
          {table.widths.map((w, i) => (
            <col key={i} style={{ width: `${(w / total) * 100}%` }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {table.headers.map((h, i) => (
              <th key={i} className="border-b border-border py-1.5 pr-2 text-left font-medium text-muted-foreground">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} className="border-b border-border py-1.5 pr-2 align-top [overflow-wrap:anywhere]">
                  <Inlines nodes={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A PNG of the vault. Read through the app, never from the network. */
export function VaultImage({ sha256, alt }: { sha256: string; alt: string }) {
  const [image, setImage] = useState<{ url: string } | { error: string } | null>(null);
  useEffect(() => {
    let live = true;
    let url: string | null = null;
    blobUrl(sha256, "image/png").then(
      (created) => {
        url = created;
        if (live) setImage({ url: created });
        else URL.revokeObjectURL(created);
      },
      (e: unknown) => live && setImage({ error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [sha256]);
  if (image && "url" in image) return <img src={image.url} alt={alt} className="max-h-120 max-w-full rounded-md" />;
  return (
    <div className="hatch flex h-24 items-center justify-center rounded-md px-4 text-center text-xs text-muted-foreground">
      {image ? `Imagem não carregada. ${image.error}` : "Carregando imagem"}
    </div>
  );
}

const HEADING = ["text-base font-semibold", "text-sm font-semibold", "text-sm font-medium"];

function Block({ block }: { block: IRBlock }): ReactNode {
  switch (block.type) {
    case "paragraph":
      return (
        <p>
          <Inlines nodes={block.inlines} />
        </p>
      );
    case "heading":
      return (
        <p role="heading" aria-level={Math.min(block.level + 2, 6)} className={HEADING[Math.min(block.level, 3) - 1]}>
          <Inlines nodes={block.inlines} />
        </p>
      );
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List
          start={block.ordered ? block.start : undefined}
          className={cn("flex flex-col gap-1 pl-5", block.ordered ? "list-decimal" : "list-disc")}
        >
          {block.items.map((item, i) => (
            <li key={i}>
              <IRBlocks blocks={item} />
            </li>
          ))}
        </List>
      );
    }
    case "quote":
      return (
        <blockquote className="border-l-2 border-border-strong pl-3 text-muted-foreground">
          <IRBlocks blocks={block.blocks} />
        </blockquote>
      );
    case "code":
      return <pre className="overflow-x-auto rounded-md bg-sunken p-3 font-mono text-xs">{block.text}</pre>;
    case "rule":
      return <hr className="border-border" />;
    case "judgment":
      return (
        <div className="border-l-2 border-foreground pl-3">
          <p>
            {block.lead} <Inlines nodes={block.inlines} />
          </p>
          <p className="text-muted-foreground">
            Confiança: {block.confidence}. Base: <Inlines nodes={block.basis} />
          </p>
        </div>
      );
    case "image":
      return (
        <figure className="flex flex-col gap-1.5">
          <VaultImage sha256={block.sha256} alt={block.alt} />
          {block.caption && <figcaption className="text-xs text-muted-foreground">{block.caption}</figcaption>}
        </figure>
      );
    case "table":
      return <Table table={block} />;
  }
}

export function IRBlocks({ blocks }: { blocks: IRBlock[] }) {
  return (
    <div className="flex flex-col gap-2">
      {blocks.map((block, i) => (
        <Block key={i} block={block} />
      ))}
    </div>
  );
}
