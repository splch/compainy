import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AutoAwesomeIcon, thingPage, useMakeState, type MakeProps } from "@earendil-works/pi-roam/v1/web";
import { Auto, compainy } from "./plugin.ts";

const messages = compainy.messages({ en: { title: "Compainy" } });
function Note() {
  return <p>Sign in to Claude, Codex, or Google AI Ultra. Each connected plan may receive your chat and tool results. If available, OpenRouter’s classifier receives prompt excerpts and recent tool names.</p>;
}
function Make({ onState }: MakeProps<{}>) {
  useMakeState(onState, () => ({ kind: "ready", name: "Compainy", input: {} }), []);
  return <Note />;
}
export default defineFacet((_, self) => {
  self.contribute(Translations, messages.translations);
  thingPage(self, Auto, { title: messages.message("title"), icon: AutoAwesomeIcon, configuration: true,
    views: [], make: { component: Make }, settings: { component: Note } });
});
