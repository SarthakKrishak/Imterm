import { Smartphone } from "lucide-react";
import { Group, Header, Row } from "../controls";

export function RemoteSettings() {
  return (
    <>
      <Header title="Remote" desc="Control Termium from your phone." />
      <Group>
        <Row label="Dropping soon" desc="Working on it" lead={<Smartphone size={18} />} />
      </Group>
    </>
  );
}
