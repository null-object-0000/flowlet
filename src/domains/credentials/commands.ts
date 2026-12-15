import { invokeCommand, toAppError } from "../../platform/host/client";
import type {
  CliAuthToken,
  CredentialCheck,
  CredentialScope,
  CredentialProvider,
  ServiceCredential,
  ServiceCredentialInput,
  ServiceCredentialReveal,
} from "./types";

/** 服务凭据命令适配器：页面/feature 不直接拼命令名。 */

function toAppErr(code: string) {
  return (err: unknown) => {
    throw toAppError(err, code);
  };
}

export const credentialCommands = {
  listProviders: (): Promise<CredentialProvider[]> =>
    invokeCommand<CredentialProvider[]>("list_credential_providers").catch(
      toAppErr("credential_providers_failed"),
    ),

  list: (): Promise<ServiceCredential[]> =>
    invokeCommand<ServiceCredential[]>("list_service_credentials").catch(
      toAppErr("credential_list_failed"),
    ),

  /**
   * 保存即校验：服务端会先调一次上游（GitLab `/user`），失败时不落库。
   * `insecure` 用于内网自签证书，逐次显式传入，不持久化。
   */
  save: (input: ServiceCredentialInput, insecure = false): Promise<ServiceCredential> =>
    invokeCommand<ServiceCredential>("save_service_credential", { input, insecure }).catch(
      toAppErr("credential_save_failed"),
    ),

  test: (id: string, insecure = false): Promise<CredentialCheck> =>
    invokeCommand<CredentialCheck>("test_service_credential", { id, insecure }).catch(
      toAppErr("credential_test_failed"),
    ),

  setScope: (ids: string[], scope: CredentialScope) =>
    invokeCommand<number>("set_service_credential_scope", { ids, scope }).catch(toAppErr("credential_scope_failed")),

  remove: (id: string): Promise<void> =>
    invokeCommand<void>("delete_service_credential", { id }).catch(toAppErr("credential_delete_failed")),

  /**
   * 查看已保存凭据的原始 token：仅管理鉴权可用（CLI token 作用域禁止）。
   * 返回值含明文，调用方用完即弃，不要写入任何缓存/日志。
   */
  reveal: (id: string): Promise<ServiceCredentialReveal> =>
    invokeCommand<ServiceCredentialReveal>("reveal_service_credential", { id }).catch(
      toAppErr("credential_reveal_failed"),
    ),

  /**
   * 已授权的 CLI（`flowlet login` 签发，作用域 `credentials:read`）。
   * 桌面 Node Host Host 暂未实现该命令，调用会拒绝；UI 按「当前 Host 不支持」优雅降级。
   */
  listCliAuthTokens: (): Promise<CliAuthToken[]> =>
    invokeCommand<CliAuthToken[]>("list_cli_auth_tokens").catch(toAppErr("cli_auth_tokens_failed")),

  /** 撤销一把 CLI 授权；服务端幂等（不存在也返回成功）。 */
  revokeCliAuthToken: (id: string): Promise<void> =>
    invokeCommand<void>("revoke_cli_auth_token", { id }).catch(toAppErr("cli_auth_token_revoke_failed")),
};