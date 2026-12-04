import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import { registerStoreContractTests } from "./contract.ts";

registerStoreContractTests(createMemoryStore, "memory");
