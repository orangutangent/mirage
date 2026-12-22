import { AgentControls } from "@/components/AgentControls";
import { Card, Updater, DragButton, CustomCursor, Button } from "@/components";
import {
  SystemAudio,
  Completion,
  AudioVisualizer,
  StatusIndicator,
} from "./components";
import { useApp } from "@/hooks";
import { useApp as useAppContext } from "@/contexts";
import logo from "@/assets/mirage.svg";
import { invoke } from "@tauri-apps/api/core";
import { ErrorBoundary } from "react-error-boundary";
import { ErrorLayout } from "@/layouts";
import { getPlatform } from "@/lib";

const App = () => {
  const { isHidden, systemAudio } = useApp();
  const { customizable } = useAppContext();
  const platform = getPlatform();

  const openDashboard = async () => {
    try {
      await invoke("open_dashboard");
    } catch (error) {
      console.error("Failed to open dashboard:", error);
    }
  };

  return (
    <ErrorBoundary
      fallbackRender={() => {
        return <ErrorLayout isCompact />;
      }}
      resetKeys={["app-error"]}
      onReset={() => {
        console.log("Reset");
      }}
    >
      <div
        className={`w-screen h-screen flex overflow-hidden justify-center items-start ${
          isHidden ? "hidden pointer-events-none" : ""
        }`}
      >
        <Card className="w-full flex flex-col gap-2 p-2">
          <AgentControls compact />
          <div className="flex items-center gap-2 w-full">
            <SystemAudio {...systemAudio} />
            {systemAudio?.capturing ? (
              <div className="flex flex-row items-center gap-2 justify-between w-full">
                <div className="flex flex-1 items-center gap-2">
                  <AudioVisualizer isRecording={systemAudio?.capturing} />
                </div>
                <div className="flex !w-fit items-center gap-2">
                  <StatusIndicator
                    setupRequired={systemAudio.setupRequired}
                    error={systemAudio.error}
                    isProcessing={systemAudio.isProcessing}
                    isAIProcessing={systemAudio.isAIProcessing}
                    capturing={systemAudio.capturing}
                  />
                </div>
              </div>
            ) : null}

            <div
              className={`${
                systemAudio?.capturing
                  ? "hidden w-full fade-out transition-all duration-300"
                  : "w-full flex flex-row gap-2 items-center"
              }`}
            >
              <Completion isHidden={isHidden} />
              <Button
                size={"icon"}
                className="cursor-pointer"
                title="Open dashboard"
                onClick={openDashboard}
              >
                <img src={logo} className="size-7" alt="Mirage" />
              </Button>
            </div>

            <Updater />
            <DragButton />
          </div>
        </Card>
        {customizable.cursor.type === "invisible" && platform !== "linux" ? (
          <CustomCursor />
        ) : null}
      </div>
    </ErrorBoundary>
  );
};

export default App;
