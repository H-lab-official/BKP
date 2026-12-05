import { optimizeControllerChannels } from "./controller-optimizer";
self.onmessage = (event) => {
  try {
    self.postMessage({
      result: optimizeControllerChannels(
        event.data.controllers,
        event.data.radius,
      ),
    });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : "จัด Channel ไม่สำเร็จ",
    });
  }
};
