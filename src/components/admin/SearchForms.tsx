"use client";

import { saveSearchSettingsAction } from "@/app/admin/actions/search";
import { AdminForm, Input, TextArea } from "@/components/admin/forms";

export function SearchSettingsForm({
  initial,
  disabled,
}: {
  initial: { google: string; bing: string; profiles: string };
  disabled?: boolean;
}) {
  return (
    <AdminForm
      action={saveSearchSettingsAction}
      submit="Save"
      disabled={disabled}
    >
      {(state) => (
        <div className="flex flex-col gap-5">
          <Input
            label="Google Search Console code"
            name="google"
            hint='In Search Console, add the site as a "URL prefix" property and choose "HTML tag". Paste the tag or just the code.'
            dir="ltr"
            spellCheck={false}
            defaultValue={state.values?.google ?? initial.google}
            error={state.fields?.google}
          />
          <Input
            label="Bing Webmaster Tools code"
            name="bing"
            hint='Optional. In Bing Webmaster Tools choose "HTML Meta Tag" and paste the tag or the code.'
            dir="ltr"
            spellCheck={false}
            defaultValue={state.values?.bing ?? initial.bing}
            error={state.fields?.bing}
          />
          <TextArea
            label="The store's social profiles"
            name="profiles"
            hint="One link per line, such as your Instagram or Facebook page. Search engines are told they belong to the same business."
            dir="ltr"
            rows={4}
            spellCheck={false}
            defaultValue={state.values?.profiles ?? initial.profiles}
            error={state.fields?.profiles}
          />
        </div>
      )}
    </AdminForm>
  );
}
