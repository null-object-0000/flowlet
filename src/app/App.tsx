import { HostCatalog } from "../domains/modelCatalog/HostCatalog";
import { AppProviders } from "./providers";
import { AppRouter } from "./router";

export default function App() {
  return (
    <AppProviders>
      <HostCatalog><AppRouter /></HostCatalog>
    </AppProviders>
  );
}