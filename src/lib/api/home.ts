import { invoke } from "@tauri-apps/api/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isTauri } from "@/lib/tauri";

/* Mirrors src-tauri/src/home.rs */
export interface HomeCardPref {
  key: string;
  visible: boolean;
}

export const homeApi = {
  get: () => invoke<HomeCardPref[]>("home_cards_get"),
  save: (cards: HomeCardPref[]) => invoke<void>("home_cards_save", { cards }),
};

export function useHomeCardPrefs() {
  return useQuery({ queryKey: ["home-cards"], queryFn: homeApi.get, enabled: isTauri() });
}

export function useSaveHomeCards() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: homeApi.save,
    onMutate: (cards) => qc.setQueryData(["home-cards"], cards), // optimistic
    onSettled: () => qc.invalidateQueries({ queryKey: ["home-cards"] }),
  });
}
