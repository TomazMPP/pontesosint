/** Control of one type-specific field of the creation dialog. */
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ACCOUNT_STATUS_LABEL, ACCOUNT_STATUSES, PLATFORMS, platformLabel } from "@/domain/model";
import type { EntityField } from "./profile/entity-fields";

const NONE = "none";
const platforms = PLATFORMS.map((value) => ({ value: value as string, label: platformLabel(value) }));
const statuses = [
  { value: NONE, label: "Não informada" },
  ...ACCOUNT_STATUSES.map((value) => ({ value: value as string, label: ACCOUNT_STATUS_LABEL[value] })),
];

export function NewEntityField({
  kind,
  value,
  onChange,
}: {
  kind: EntityField["kind"];
  value: string;
  onChange: (value: string) => void;
}) {
  if (kind === "platform") return <Select value={value || null} onValueChange={onChange} options={platforms} />;
  if (kind === "account_status") {
    return <Select value={value || NONE} onValueChange={(v) => onChange(v === NONE ? "" : v)} options={statuses} />;
  }
  return (
    <Input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={kind === "code" ? "font-mono" : kind === "text" ? undefined : "tabular"}
    />
  );
}
