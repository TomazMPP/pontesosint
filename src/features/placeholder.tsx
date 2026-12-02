import type { ReactNode } from "react";
import { Page, PageBody, PageHeader } from "@/components/domain/page";
import { EmptyState } from "@/components/ui/misc";

/** Temporary page body for modules that are not built yet. */
export function Placeholder({ title, description, icon }: { title: string; description: string; icon: ReactNode }) {
  return (
    <Page>
      <PageHeader title={title} />
      <PageBody>
        <EmptyState icon={icon} title="Em construção" description={description} />
      </PageBody>
    </Page>
  );
}
