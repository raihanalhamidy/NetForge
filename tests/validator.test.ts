import { describe, expect, it } from "vitest";
import {
  getTemplateWarnings,
  NetworkValidationError,
  validateNetworkData,
  validateTemplateRequirements,
} from "../src/core/validator.js";

function createValidData() {
  return {
    device: {
      hostname: "SW-CORE-01",
      vendor: "mikrotik" as const,
      mgmt_ip: "192.168.10.2/24",
      gateway: "192.168.10.1",
    },
    vlans: [
      { id: 10, name: "MGMT", description: "Management Network" },
      { id: 20, name: "STAFF" },
    ],
    interfaces: {
      trunk: ["ether1", "ether2"],
      access: [{ name: "ether3", vlan_id: 20 }],
    },
  };
}

describe("validateNetworkData", () => {
  it("accepts complete valid network configuration data", () => {
    const input = createValidData();
    const result = validateNetworkData(input);

    expect(result).toEqual(input);
  });

  it("accepts minimal valid network configuration without optional fields", () => {
    const input = {
      device: {
        hostname: "RTR-EDGE-01",
        vendor: "generic",
        mgmt_ip: "10.0.0.1/8",
      },
      vlans: [{ id: 1, name: "DEFAULT" }, { id: 4094, name: "MAX_VLAN" }],
      interfaces: {
        trunk: ["eth0"],
      },
    };

    const result = validateNetworkData(input);
    expect(result.device.vendor).toBe("generic");
    expect(result.device.gateway).toBeUndefined();
    expect(result.interfaces.access).toBeUndefined();
  });

  it("rejects VLAN ID below 1", () => {
    const input = createValidData();
    input.vlans[0].id = 0;

    expect(() => validateNetworkData(input)).toThrow(NetworkValidationError);
    expect(() => validateNetworkData(input)).toThrow(/vlans\.0\.id/);
  });

  it("rejects VLAN ID above 4094", () => {
    const input = createValidData();
    input.vlans[0].id = 4095;

    expect(() => validateNetworkData(input)).toThrow(NetworkValidationError);
    expect(() => validateNetworkData(input)).toThrow(/vlans\.0\.id/);
  });

  it("rejects non-integer (decimal) VLAN ID", () => {
    const input = createValidData();
    input.vlans[0].id = 10.5;

    expect(() => validateNetworkData(input)).toThrow(NetworkValidationError);
    expect(() => validateNetworkData(input)).toThrow(/vlans\.0\.id/);
  });

  it("rejects invalid access interface VLAN ID", () => {
    const input = createValidData();
    input.interfaces.access = [{ name: "ether3", vlan_id: 5000 }];

    expect(() => validateNetworkData(input)).toThrow(NetworkValidationError);
    expect(() => validateNetworkData(input)).toThrow(
      /interfaces\.access\.0\.vlan_id/
    );
  });

  it.each([
    "192.168.10.2",
    "256.168.10.2/24",
    "192.168.10.2/33",
    "invalid-ip",
    "192.168.10/24",
  ])("rejects invalid mgmt_ip format: %s", (badIp) => {
    const input = createValidData();
    input.device.mgmt_ip = badIp;

    expect(() => validateNetworkData(input)).toThrow(NetworkValidationError);
    expect(() => validateNetworkData(input)).toThrow(/device\.mgmt_ip/);
  });

  it("rejects unsupported vendor values", () => {
    const input = {
      ...createValidData(),
      device: {
        ...createValidData().device,
        vendor: "juniper",
      },
    };

    expect(() => validateNetworkData(input)).toThrow(NetworkValidationError);
    expect(() => validateNetworkData(input)).toThrow(/device\.vendor/);
  });

  it("accepts optional ip_pools, pppoe, and olt fields when valid", () => {
    const input = {
      ...createValidData(),
      ip_pools: [
        { name: "pool-pppoe", ranges: "100.64.10.2-100.64.10.254" },
      ],
      pppoe: {
        service_name: "ISP-PPPOE",
        interface: "vlan100",
        default_profile: "10M",
        profiles: [
          {
            name: "10M",
            local_address: "100.64.10.1",
            remote_pool: "pool-pppoe",
            rate_limit: "10M/10M",
            dns_servers: ["1.1.1.1", "8.8.8.8"],
          },
        ],
      },
      olt: {
        vendor: "vsol" as const,
        pon_ports: [1, 2],
        dba_profiles: [{ id: 10, name: "DBA-100M", bandwidth_kbps: 102400 }],
        ont_profiles: [
          {
            profile_id: 10,
            name: "ONT-INET",
            vlan_id: 100,
            upload_limit: "20M",
            download_limit: "20M",
          },
        ],
      },
    };

    const result = validateNetworkData(input);
    expect(result.ip_pools).toHaveLength(1);
    expect(result.pppoe?.profiles).toHaveLength(1);
    expect(result.olt?.vendor).toBe("vsol");
  });

  it("rejects invalid ip_pools range format and invalid OLT ONT VLAN ID", () => {
    const input = {
      ...createValidData(),
      ip_pools: [{ name: "bad-pool", ranges: "not-an-ip-range" }],
      olt: {
        vendor: "zte" as const,
        ont_profiles: [{ profile_id: 1, name: "BAD-ONT", vlan_id: 5000 }],
      },
    };

    expect(() => validateNetworkData(input)).toThrow(NetworkValidationError);
    expect(() => validateNetworkData(input)).toThrow(/ip_pools\.0\.ranges/);
  });
});

describe("validateTemplateRequirements", () => {
  it("fails for isp_pppoe.njk when pppoe and ip_pools are missing", () => {
    const input = createValidData();

    expect(() =>
      validateTemplateRequirements("templates/mikrotik/isp_pppoe.njk", input)
    ).toThrow(NetworkValidationError);
    expect(() =>
      validateTemplateRequirements("templates/mikrotik/isp_pppoe.njk", input)
    ).toThrow(
      /Template 'isp_pppoe\.njk' membutuhkan konfigurasi 'pppoe' dan 'ip_pools' di dalam YAML/
    );
  });

  it("fails for isp_pppoe.njk when ip_pools is empty or pppoe is missing", () => {
    const withEmptyPools = {
      ...createValidData(),
      ip_pools: [],
      pppoe: {
        service_name: "ISP-PPPOE",
        interface: "vlan100",
        profiles: [{ name: "10M", remote_pool: "pool-1" }],
      },
    };

    expect(() =>
      validateTemplateRequirements("isp_pppoe.njk", withEmptyPools)
    ).toThrow(NetworkValidationError);

    const withoutPppoe = {
      ...createValidData(),
      ip_pools: [{ name: "pool-1", ranges: "100.64.0.2-100.64.0.254" }],
    };

    expect(() =>
      validateTemplateRequirements("templates/mikrotik/isp_pppoe.njk", withoutPppoe)
    ).toThrow(NetworkValidationError);
  });

  it("passes for isp_pppoe.njk when pppoe and ip_pools are present and non-empty", () => {
    const validPppoe = {
      ...createValidData(),
      ip_pools: [{ name: "pool-1", ranges: "100.64.0.2-100.64.0.254" }],
      pppoe: {
        service_name: "ISP-PPPOE",
        interface: "vlan100",
        profiles: [{ name: "10M", remote_pool: "pool-1" }],
      },
    };

    expect(() =>
      validateTemplateRequirements("templates/mikrotik/isp_pppoe.njk", validPppoe)
    ).not.toThrow();
  });

  it("fails for gpon_profile.njk when olt block is missing or empty", () => {
    const input = createValidData();

    expect(() =>
      validateTemplateRequirements("templates/olt/gpon_profile.njk", input)
    ).toThrow(NetworkValidationError);
    expect(() =>
      validateTemplateRequirements("templates/olt/gpon_profile.njk", input)
    ).toThrow(/Template 'gpon_profile\.njk' membutuhkan konfigurasi 'olt'/);

    expect(() =>
      validateTemplateRequirements("gpon_profile.njk", { ...input, olt: {} })
    ).toThrow(NetworkValidationError);
  });

  it("passes for gpon_profile.njk when olt block is defined and emits warnings for omitted sub-blocks", () => {
    const partialOlt = {
      ...createValidData(),
      olt: { vendor: "vsol" as const },
    };

    expect(() =>
      validateTemplateRequirements("templates/olt/gpon_profile.njk", partialOlt)
    ).not.toThrow();

    const warnings = getTemplateWarnings(
      "templates/olt/gpon_profile.njk",
      partialOlt
    );
    expect(warnings).toHaveLength(3);
  });
});

