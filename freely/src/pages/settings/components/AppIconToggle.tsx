import { Switch, Label, Header } from "@/components";
import { useApp } from "@/contexts";

interface AppIconToggleProps {
  className?: string;
}

export const AppIconToggle = ({ className }: AppIconToggleProps) => {
  const { customizable, toggleAppIconVisibility } = useApp();

  const handleSwitchChange = async (checked: boolean) => {
    await toggleAppIconVisibility(checked);
  };

  return (
    <div id="app-icon" className={`space-y-2 ${className}`}>
      <Header
        title="Dock icon"
        description="Applies while Mirage is open."
        isMainTitle
      />
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <div>
            <Label className="text-sm font-medium">
              Hide Dock icon
            </Label>
          </div>
        </div>
        <Switch
          checked={!customizable.appIcon.isVisible}
          onCheckedChange={hidden => handleSwitchChange(!hidden)}
          aria-label="Toggle app icon visibility"
        />
      </div>
    </div>
  );
};
