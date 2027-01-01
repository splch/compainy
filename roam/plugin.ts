import { editor, obj, plugin } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";

export const compainy = plugin("home.compainy");
export const Auto = compainy.thing("auto", {
  implements: ModelProvider, version: 1, ticks: {}, input: obj({}),
  make: { atLeast: editor, for: "people" },
});
