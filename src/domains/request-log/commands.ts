import { invokeCommand, toAppError } from "../../platform/host/client";
import type { RequestLogChannelAccountOptions, RequestLogClient, RequestLogFilter, RequestLogModelOptions, RequestLogPage, RequestLogRow } from "./types";

export const requestLogCommands = {
  list: (filter: RequestLogFilter): Promise<RequestLogPage> =>
    invokeCommand<RequestLogPage>("list_request_logs", {
      filter: {
        page: filter.page,
        page_size: filter.pageSize,
        status: filter.status,
        client_id: filter.clientId,
        channel_id: filter.channelId,
        account_id: filter.accountId,
        search: filter.search,
        time_range: filter.timeRange,
        model: filter.model,
        model_kind: filter.modelKind,
        start_at: filter.startAt,
        end_at: filter.endAt,
        token_status: filter.tokenStatus,
        ...(filter.sessionStatus === "unassigned" ? { session_status: "unassigned" } : {}),
      },
    }).catch(toRequestLogError("request_log_list_failed")),

  clients: (): Promise<RequestLogClient[]> =>
    invokeCommand<RequestLogClient[]>("list_request_log_clients").catch(toRequestLogError("request_log_clients_failed")),

  models: (): Promise<RequestLogModelOptions> =>
    invokeCommand<RequestLogModelOptions>("list_request_log_models").catch(toRequestLogError("request_log_models_failed")),

  channelAccounts: (): Promise<RequestLogChannelAccountOptions> =>
    invokeCommand<RequestLogChannelAccountOptions>("list_request_log_channel_accounts").catch(toRequestLogError("request_log_channel_accounts_failed")),

  detail: (requestId: string): Promise<RequestLogRow[]> =>
    invokeCommand<RequestLogRow[]>("get_request_log_detail", { requestId }).catch(toRequestLogError("request_log_detail_failed")),

  cleanup: (keepDays: number): Promise<[number, number]> =>
    invokeCommand<[number, number]>("cleanup_old_logs", { keepDays }).catch(toRequestLogError("request_log_cleanup_failed")),
};

function toRequestLogError(code: string) {
  return (error: unknown) => {
    throw toAppError(error, code);
  };
}
