import { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { describe, expect, it } from "vitest";

import api from "./api";

/** Faz o servidor responder com `status` e devolve o aviso que a tela mostra. */
async function friendlyMessageFor(status: number, data: unknown) {
  const adapter = async (config: InternalAxiosRequestConfig) => {
    const response = { status, data, statusText: "", headers: {}, config };
    throw new AxiosError("falha", undefined, config, null, response);
  };
  const error = await api.post("auth/login", {}, { adapter }).catch((e) => e);
  return error.friendlyMessage;
}

describe("aviso de erro do login", () => {
  it("mostra o limite de tentativas em vez de senha errada", async () => {
    expect(
      await friendlyMessageFor(429, {
        statusCode: 429,
        message: "Muitas tentativas. Aguarde alguns minutos e tente de novo.",
        retryAfter: 600,
      }),
    ).toBe("Muitas tentativas. Aguarde alguns minutos e tente de novo.");
  });

  it("avisa para aguardar mesmo se o 429 vier sem mensagem", async () => {
    expect(await friendlyMessageFor(429, "")).toContain("Muitas tentativas");
  });

  it("continua sem revelar se o e-mail existe quando a senha está errada", async () => {
    expect(
      await friendlyMessageFor(401, { message: "Usuário não encontrado" }),
    ).toBe("Credenciais inválidas. Verifique e tente novamente.");
  });
});
