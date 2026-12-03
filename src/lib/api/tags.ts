import { invoke } from "@tauri-apps/api/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isTauri } from "@/lib/tauri";

/* Mirrors src-tauri/src/tags.rs */
export interface Tag {
  id: string;
  name: string;
  color: string | null; // key of TAG_COLORS
}

export const tagsApi = {
  list: () => invoke<Tag[]>("tags_list"),
  create: (name: string, color: string | null) => invoke<Tag>("tag_create", { name, color }),
  remove: (id: string) => invoke<void>("tag_delete", { id }),
};

export function useTags() {
  return useQuery({ queryKey: ["tags"], queryFn: tagsApi.list, enabled: isTauri() });
}

export function useTagMutation<A, R>(fn: (args: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ["tags"] }), qc.invalidateQueries({ queryKey: ["tasks"] })]),
  });
}
