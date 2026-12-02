/** The profile of one entity: header, tabs and what each of them shows. */
import { useEffect, useMemo, useRef } from "react";
import { useSearchParams } from "react-router";
import { useDb } from "@/app/query";
import type { Entity } from "@/domain/model";
import { EVIDENCE_TABLES, listEvidence } from "@/repo/evidence";
import { listNotes, NOTE_TABLES } from "@/repo/notes";
import { ATTRIBUTE_TABLES, evidenceAbout, listAttributes, listRelations, RELATION_TABLES } from "@/repo/statements";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { EvidenceSection } from "@/features/evidence/EvidenceSection";
import { NotesSection } from "@/features/notes/NotesSection";
import { ProfileHeader } from "./ProfileHeader";
import { ProfileProvider } from "./ProfileProvider";
import { identitySections, interestStatements, networkStatements, tabsFor, type TabId } from "./sections";
import { isLive, ofAttribute, ofRelation } from "./statement";
import { HistoryTab, HypothesesTab, IdentitiesTab, InterestsTab, NetworksTab, RelationsTab, SummaryTab } from "./tabs";
import { buildTimeline } from "./timeline";
import { TimelineTab } from "./TimelineTab";

const ABOUT_TABLES = ["evidence", "evidence_entity", "citation", "attribute", "relation"];

/** Everything the tabs list, read once, so that they can also say how much they have. */
function useProfileData({ id, type }: Entity) {
  const { data: attributes, error: attributesError } = useDb(
    ["profile-attributes", id],
    (db) => listAttributes(db, id, { includeRetracted: true }),
    ATTRIBUTE_TABLES,
  );
  const { data: relations, error: relationsError } = useDb(
    ["profile-relations", id],
    (db) => listRelations(db, id, { includeRetracted: true }),
    [...RELATION_TABLES, "entity"],
  );
  const { data: dated, error: datedError } = useDb(
    ["profile-timeline-evidence", id],
    (db) => evidenceAbout(db, id),
    ABOUT_TABLES,
  );
  const { data: notes } = useDb(
    ["profile-notes", id],
    (db) => listNotes(db, { entityId: id }),
    [...NOTE_TABLES, "note_entity"],
  );
  const { data: evidence } = useDb(
    ["profile-evidence", id],
    (db) => listEvidence(db, { entityId: id }),
    [...EVIDENCE_TABLES, ...ABOUT_TABLES],
  );
  const data = useMemo(() => {
    if (!attributes || !relations || !dated) return null;
    const ofAttributes = attributes.map(ofAttribute);
    const ofRelations = relations.map(ofRelation);
    const all = [...ofAttributes, ...ofRelations];
    const identities = identitySections(type, all);
    const networks = networkStatements(type, ofRelations);
    const interests = interestStatements(ofAttributes);
    const hypotheses = all.filter((s) => s.row.status === "hypothesis");
    const timeline = buildTimeline({ attributes, relations, evidence: dated });
    const live = (list: typeof all) => list.filter(isLive).length;
    const counts: Partial<Record<TabId, number>> = {
      identities: live(identities.flatMap((s) => s.statements)),
      networks: live(networks),
      interests: live(interests),
      timeline: timeline.dated.length,
      relations: live(ofRelations),
      notes: notes?.length,
      hypotheses: notes && notes.filter((n) => n.kind === "hypothesis").length + live(hypotheses),
      evidence: evidence?.length,
    };
    return { attributes: ofAttributes, relations: ofRelations, all, networks, interests, hypotheses, timeline, counts };
  }, [type, attributes, relations, dated, notes, evidence]);
  return { data, error: attributesError ?? relationsError ?? datedError };
}

/** Keeps the selected tab in sight. Only the strip scrolls: scrollIntoView would also move the page under it. */
function useSelectedInSight(tab: TabId, data: unknown) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const selected = strip.current?.querySelector("[role=tab][aria-selected=true]");
    if (!strip.current || !selected) return;
    const view = strip.current.getBoundingClientRect();
    const box = selected.getBoundingClientRect();
    strip.current.scrollLeft += Math.min(0, box.left - view.left) + Math.max(0, box.right - view.right);
    // The counts that come with the data make the tabs wider.
  }, [tab, data]);
  return strip;
}

const panel = "flex-none px-4 py-4 sm:px-6";

export function Profile({ entity }: { entity: Entity }) {
  const [params, setParams] = useSearchParams();
  const { data, error } = useProfileData(entity);
  const tabs = tabsFor(entity.type);
  const tab = tabs.find((t) => t.id === params.get("tab"))?.id ?? "summary";
  const focusNoteId = params.get("note");
  const strip = useSelectedInSight(tab, data);
  // Only the tab stays in the address: a highlighted note belongs to the link that was followed.
  const setTab = (next: TabId) => setParams(next === "summary" ? {} : { tab: next }, { replace: true });

  return (
    <ProfileProvider entity={entity}>
      {/* The whole page scrolls: on a small window the header must not take the room of the content. */}
      <Tabs value={tab} onValueChange={(v) => setTab(v as TabId)} className="h-full scroll-pt-11 overflow-y-auto">
        <ProfileHeader />
        {/* The hairline is a shadow and the padding one pixel, so that the indicator covers it without scrolling. */}
        <div
          ref={strip}
          className="sticky top-0 z-10 overflow-x-auto bg-background pb-px shadow-[inset_0_-1px_0_var(--border)] [scrollbar-width:none]"
        >
          <TabsList className="w-max min-w-full border-b-0 px-2 sm:px-4" aria-label="Seções do perfil">
            {tabs.map((t) => (
              <TabsTab key={t.id} value={t.id}>
                {t.label}
                {data?.counts[t.id] != null && (
                  <span className="tabular text-xs text-faint-foreground">{data.counts[t.id]}</span>
                )}
              </TabsTab>
            ))}
          </TabsList>
        </div>
        {data ? (
          <>
            <TabsPanel value="summary" className={panel}>
              <SummaryTab
                attributes={data.attributes}
                relations={data.relations}
                onAllRelations={() => setTab("relations")}
              />
            </TabsPanel>
            <TabsPanel value="identities" className={panel}>
              <IdentitiesTab statements={data.all} />
            </TabsPanel>
            <TabsPanel value="networks" className={panel}>
              <NetworksTab statements={data.networks} />
            </TabsPanel>
            <TabsPanel value="interests" className={panel}>
              <InterestsTab statements={data.interests} />
            </TabsPanel>
            <TabsPanel value="timeline" className={panel}>
              <TimelineTab timeline={data.timeline} />
            </TabsPanel>
            <TabsPanel value="relations" className={panel}>
              <RelationsTab relations={data.relations} />
            </TabsPanel>
            <TabsPanel value="notes" className={panel}>
              <NotesSection entityId={entity.id} focusNoteId={focusNoteId} readOnly={entity.deleted_at != null} />
            </TabsPanel>
            <TabsPanel value="hypotheses" className={panel}>
              <HypothesesTab statements={data.hypotheses} focusNoteId={focusNoteId} />
            </TabsPanel>
            <TabsPanel value="evidence" className={panel}>
              <EvidenceSection entityId={entity.id} readOnly={entity.deleted_at != null} />
            </TabsPanel>
            <TabsPanel value="history" className={panel}>
              <HistoryTab />
            </TabsPanel>
          </>
        ) : error ? (
          <EmptyState title="Não foi possível ler o perfil" description={error.message} />
        ) : (
          <Spinner className="m-6" />
        )}
      </Tabs>
    </ProfileProvider>
  );
}
