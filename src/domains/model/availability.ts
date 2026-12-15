import type { ChannelAccount } from "../account/types";
import type { ChannelPreset } from "../channel/types";
import { canonicalModelId, modelSupportsProtocol } from "../modelCatalog/identity";
import type { RouteCandidate } from "./types";

export function usableAccount(account?: ChannelAccount): account is ChannelAccount {
  return Boolean(account?.enabled && account.api_key.trim() && account.credential_status === "healthy");
}

export function usableRoute(route: RouteCandidate, account?: ChannelAccount, channel?: ChannelPreset & { enabled?: boolean }) {
  const id = canonicalModelId(route.virtual_model_id);
  return Boolean(route.enabled && usableAccount(account) && channel && channel.enabled !== false &&
    (!account.channel_id || account.channel_id === route.channel_id) &&
    (!channel.supported_protocols || channel.supported_protocols.includes(route.client_protocol)) &&
    id && id === canonicalModelId(route.upstream_model) && modelSupportsProtocol(id, route.client_protocol));
}
