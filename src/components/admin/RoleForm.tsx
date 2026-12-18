import { saveRoleAction } from "@/app/admin/actions/staff";
import { AdminForm, Check, Input, TextArea } from "@/components/admin/forms";
import { Panel } from "@/components/admin/ui";
import { permissionList } from "@/lib/auth/permissions";
import type { RoleListing } from "@/lib/staff/core";

const areaNames: Record<string, string> = {
  dashboard: "Overview",
  catalog: "Catalogue and stock",
  orders: "Orders, shipping and returns",
  customers: "Customers and reviews",
  marketing: "Marketing",
  content: "Content",
  settings: "Settings",
  security: "Staff and security",
};

export function RoleForm({ role }: { role: RoleListing | null }) {
  const locked = role?.code === "owner";
  const areas = [...new Set(permissionList.map((p) => p.area))];
  return (
    <AdminForm
      action={saveRoleAction.bind(null, role?.id ?? null)}
      submit={role ? "Save role" : "Create role"}
      disabled={locked}
      className="flex flex-col gap-6"
    >
      <Panel title="Name">
        <div className="grid gap-4 md:grid-cols-2">
          <Input
            label="Name"
            name="name"
            defaultValue={role?.name ?? ""}
            maxLength={60}
            required
          />
          <TextArea
            label="What it is for"
            name="description"
            defaultValue={role?.description ?? ""}
            rows={2}
            maxLength={200}
          />
        </div>
      </Panel>
      <Panel
        title="Permissions"
        description={
          locked
            ? "The Owner role always has every permission, so it cannot be changed."
            : "Every action in the panel checks these on the server; a hidden button is never the only protection."
        }
      >
        <div className="grid gap-6 md:grid-cols-2 2xl:grid-cols-3">
          {areas.map((area) => (
            <fieldset key={area} className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">
                {areaNames[area] ?? area}
              </legend>
              {permissionList
                .filter((p) => p.area === area)
                .map((permission) => (
                  <Check
                    key={permission.code}
                    name="permission"
                    value={permission.code}
                    label={permission.description}
                    defaultChecked={
                      locked ||
                      (role?.permissions ?? []).includes(permission.code)
                    }
                  />
                ))}
            </fieldset>
          ))}
        </div>
      </Panel>
    </AdminForm>
  );
}
