'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import { Button, Field, Problem } from './ui';

export type Input = { name: string; label: string; type?: string; options?: [string, string][]; optional?: boolean; value?: string };

/** A small form. The server checks the values and its messages show under each field. */
export function AddForm({ title, path, method = 'POST', inputs, extra = {}, open }: { title: string; path: string; method?: string; inputs: Input[]; extra?: object; open?: boolean }) {
  const client = useQueryClient();
  const save = useMutation({ mutationFn: (body: object) => api(path, method, body), onSuccess: () => client.invalidateQueries() });
  const fields = save.error instanceof ApiError ? save.error.fields : {};
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const body: Record<string, unknown> = { ...extra };
    for (const i of inputs) {
      const v = String(new FormData(form).get(i.name) ?? '');
      if (v === '' && i.optional) continue;
      body[i.name] = i.type === 'number' ? Number(v) : v === 'true' ? true : v === 'false' ? false : v;
    }
    save.mutate(body, { onSuccess: () => form.reset() });
  };
  return (
    <details open={open} className="border-t border-line pt-4 first:border-0 first:pt-0"><summary className="cursor-pointer font-semibold text-sea">{title}</summary>
      <form className="mt-4 grid gap-4 sm:grid-cols-2" onSubmit={submit}>
        {inputs.map((i) => <Field key={i.name} label={i.label} error={fields[i.name]}>{i.options ? <select name={i.name} required={!i.optional}>{i.options.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select> : <input name={i.name} type={i.type ?? 'text'} step={i.type === 'number' ? 'any' : undefined} defaultValue={i.value} required={!i.optional} />}</Field>)}
        <div className="space-y-3 sm:col-span-2"><Problem error={save.error} />{save.isSuccess && <p role="status" className="text-sea">Saved.</p>}<Button type="submit" busy={save.isPending}>Save</Button></div>
      </form>
    </details>
  );
}
