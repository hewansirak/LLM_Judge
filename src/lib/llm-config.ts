import { providerForModel } from "@/lib/models";
import { ChatClient } from "@/lib/providers/client";

/** Create the chat client for whichever provider serves the model. */
export const createLLMChain = (modelId: string): ChatClient =>
  new ChatClient(providerForModel(modelId));
