import { Writable } from "node:stream";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CLIEnvironment } from "./environment.js";
import { executeImage, type ImageCommandOptions, registerImageCommand } from "./image-command.js";

// Mock fs.writeFileSync
vi.mock("node:fs", () => ({
  writeFileSync: vi.fn(),
}));

import { writeFileSync } from "node:fs";

/**
 * Mock writable stream that captures output and has optional TTY flag.
 */
class MockWritableStream extends Writable {
  public output = "";
  isTTY: boolean;

  constructor(isTTY = false) {
    super();
    this.isTTY = isTTY;
  }

  _write(chunk: Buffer | string, _encoding: string, callback: () => void): void {
    this.output += chunk.toString();
    callback();
  }

  clear(): void {
    this.output = "";
  }
}

/**
 * Creates a mock LLMist client for image generation.
 */
function createMockClient(result: {
  images: Array<{ url?: string; b64Json?: string }>;
  usage: { size: string; quality: string };
  cost?: number;
}) {
  return {
    image: {
      generate: vi.fn().mockResolvedValue(result),
    },
  };
}

/**
 * Creates a mock CLI environment.
 */
function createMockEnv(
  mockClient: ReturnType<typeof createMockClient>,
  options: { stderrTTY?: boolean; isTTY?: boolean } = {},
): CLIEnvironment & { stdout: MockWritableStream; stderr: MockWritableStream } {
  const stdout = new MockWritableStream();
  const stderr = new MockWritableStream(options.stderrTTY ?? false);

  return {
    stdin: process.stdin,
    stdout: stdout as unknown as NodeJS.WriteStream,
    stderr: stderr as unknown as NodeJS.WriteStream,
    isTTY: options.isTTY ?? false,
    createClient: () => mockClient as any,
    setExitCode: vi.fn(),
  } as unknown as CLIEnvironment & {
    stdout: MockWritableStream;
    stderr: MockWritableStream;
  };
}

describe("image-command", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  describe("executeImage", () => {
    it.each([
      "2",
      "3",
    ])("should reject count %s with one output path before generation", async (count) => {
      const mockClient = createMockClient({
        images: [{ b64Json: "Zmlyc3Q=" }, { b64Json: "c2Vjb25k" }],
        usage: { size: "1024x1024", quality: "standard" },
      });
      const env = createMockEnv(mockClient);

      await expect(
        executeImage("A sunset", { model: "dall-e-3", count, output: "result.png" }, env),
      ).rejects.toThrow(/--output.*one image/i);
      expect(mockClient.image.generate).not.toHaveBeenCalled();
      expect(writeFileSync).not.toHaveBeenCalled();
    });

    it.each([
      undefined,
      "test-image.png",
    ])("should reject an empty image result with output %s", async (output) => {
      const env = createMockEnv(
        createMockClient({
          images: [],
          usage: { size: "1024x1024", quality: "standard" },
        }),
      );

      await expect(executeImage("A sunset", { model: "dall-e-3", output }, env)).rejects.toThrow(
        /provider returned no images/i,
      );
    });

    it("should output image URL when no output file specified", async () => {
      const mockClient = createMockClient({
        images: [{ url: "https://example.com/image.png" }],
        usage: { size: "1024x1024", quality: "standard" },
      });
      const env = createMockEnv(mockClient);

      const options: ImageCommandOptions = {
        model: "dall-e-3",
        quiet: true,
      };

      await executeImage("A beautiful sunset", options, env);

      expect(mockClient.image.generate).toHaveBeenCalledWith({
        model: "dall-e-3",
        prompt: "A beautiful sunset",
        size: undefined,
        quality: undefined,
        n: 1,
        responseFormat: "url",
      });
      expect(env.stdout.output).toBe("https://example.com/image.png\n");
    });

    it("should save image to file when output option specified", async () => {
      const mockClient = createMockClient({
        images: [{ b64Json: "SGVsbG8gV29ybGQ=" }], // "Hello World" in base64
        usage: { size: "1024x1024", quality: "hd" },
      });
      const env = createMockEnv(mockClient, { stderrTTY: true });

      const options: ImageCommandOptions = {
        model: "dall-e-3",
        output: "/tmp/test-image.png",
      };

      await executeImage("A cat", options, env);

      expect(mockClient.image.generate).toHaveBeenCalledWith(
        expect.objectContaining({
          responseFormat: "b64_json",
        }),
      );
      expect(writeFileSync).toHaveBeenCalledWith(
        "/tmp/test-image.png",
        Buffer.from("SGVsbG8gV29ybGQ=", "base64"),
      );
      expect(env.stderr.output).toContain("Image saved to /tmp/test-image.png");
    });

    it("should handle multiple images", async () => {
      const mockClient = createMockClient({
        images: [
          { url: "https://example.com/image1.png" },
          { url: "https://example.com/image2.png" },
          { url: "https://example.com/image3.png" },
        ],
        usage: { size: "512x512", quality: "standard" },
      });
      const env = createMockEnv(mockClient);

      const options: ImageCommandOptions = {
        model: "dall-e-3",
        count: "3",
        quiet: true,
      };

      await executeImage("A landscape", options, env);

      expect(mockClient.image.generate).toHaveBeenCalledWith(
        expect.objectContaining({
          n: 3,
        }),
      );
      expect(env.stdout.output).toContain("https://example.com/image1.png");
      expect(env.stdout.output).toContain("https://example.com/image2.png");
      expect(env.stdout.output).toContain("https://example.com/image3.png");
    });

    it("should pass size and quality options", async () => {
      const mockClient = createMockClient({
        images: [{ url: "https://example.com/image.png" }],
        usage: { size: "1792x1024", quality: "hd" },
      });
      const env = createMockEnv(mockClient);

      const options: ImageCommandOptions = {
        model: "dall-e-3",
        size: "1792x1024",
        quality: "hd",
        quiet: true,
      };

      await executeImage("A portrait", options, env);

      expect(mockClient.image.generate).toHaveBeenCalledWith(
        expect.objectContaining({
          size: "1792x1024",
          quality: "hd",
        }),
      );
    });

    it("should show summary in TTY mode", async () => {
      const mockClient = createMockClient({
        images: [{ url: "https://example.com/image.png" }],
        usage: { size: "1024x1024", quality: "standard" },
        cost: 0.04,
      });
      const env = createMockEnv(mockClient, { stderrTTY: true });

      const options: ImageCommandOptions = {
        model: "dall-e-3",
      };

      await executeImage("A mountain", options, env);

      expect(env.stderr.output).toContain("Generating image with dall-e-3");
      expect(env.stderr.output).toContain("1 image(s)");
      expect(env.stderr.output).toContain("size: 1024x1024");
      expect(env.stderr.output).toContain("quality: standard");
      expect(env.stderr.output).toContain("cost:");
    });

    it("should suppress output in quiet mode", async () => {
      const mockClient = createMockClient({
        images: [{ url: "https://example.com/image.png" }],
        usage: { size: "1024x1024", quality: "standard" },
      });
      const env = createMockEnv(mockClient, { stderrTTY: true });

      const options: ImageCommandOptions = {
        model: "dall-e-3",
        quiet: true,
      };

      await executeImage("A river", options, env);

      // stdout should have URL but stderr should be empty
      expect(env.stdout.output).toBe("https://example.com/image.png\n");
      expect(env.stderr.output).toBe("");
    });

    it("should output base64 data when no file output and b64Json returned", async () => {
      const mockClient = createMockClient({
        images: [{ b64Json: "iVBORw0KGgoAAAANSUhEUg==" }],
        usage: { size: "1024x1024", quality: "standard" },
      });
      const env = createMockEnv(mockClient);

      const options: ImageCommandOptions = {
        model: "dall-e-3",
        quiet: true,
      };

      await executeImage("A tree", options, env);

      expect(env.stdout.output).toBe("iVBORw0KGgoAAAANSUhEUg==");
    });

    it("should output URL if file output requested but only URL returned", async () => {
      const mockClient = createMockClient({
        images: [{ url: "https://example.com/fallback.png" }],
        usage: { size: "1024x1024", quality: "standard" },
      });
      const env = createMockEnv(mockClient, { stderrTTY: true });

      const options: ImageCommandOptions = {
        model: "dall-e-3",
        output: "/tmp/test.png",
      };

      await executeImage("A bird", options, env);

      // When b64Json is not available, it should output the URL to stdout
      expect(writeFileSync).not.toHaveBeenCalled();
      expect(env.stdout.output).toBe("https://example.com/fallback.png\n");
    });

    it("should not show summary when stderr is not TTY", async () => {
      const mockClient = createMockClient({
        images: [{ url: "https://example.com/image.png" }],
        usage: { size: "1024x1024", quality: "standard" },
      });
      const env = createMockEnv(mockClient, { stderrTTY: false });

      const options: ImageCommandOptions = {
        model: "dall-e-3",
        // quiet not set, but stderr is not TTY
      };

      await executeImage("A forest", options, env);

      // No status messages when not TTY
      expect(env.stderr.output).toBe("");
    });
  });

  describe("registered image command", () => {
    describe.each([false, true])("with quiet=%s", (quiet) => {
      it.each([
        {
          source: "CLI flags",
          config: undefined,
          args: ["--count", "2", "--output", "/tmp/result.png"],
        },
        { source: "configured count", config: { count: 2 }, args: ["--output", "/tmp/result.png"] },
        {
          source: "configured output",
          config: { output: "/tmp/result.png" },
          args: ["--count", "2"],
        },
        {
          source: "configured count and output",
          config: { count: 3, output: "/tmp/result.png" },
          args: [],
        },
        {
          source: "CLI count override",
          config: { count: 1, output: "/tmp/result.png" },
          args: ["--count", "2"],
        },
      ])("should reject multiple images with one output path from $source", async ({
        config,
        args,
      }) => {
        const mockClient = createMockClient({
          images: [{ b64Json: "Zmlyc3Q=" }, { b64Json: "c2Vjb25k" }],
          usage: { size: "1024x1024", quality: "standard" },
        });
        const env = createMockEnv(mockClient, { stderrTTY: true });
        const program = new Command();
        registerImageCommand(program, env, config);

        await program.parseAsync(["image", "A sunset", ...args, ...(quiet ? ["--quiet"] : [])], {
          from: "user",
        });

        expect.soft(env.stderr.output).toMatch(/Error:.*--output.*one image/i);
        expect.soft(env.stderr.output).toMatch(/--count 1/);
        expect.soft(env.stderr.output).toMatch(/omit --output/);
        expect.soft(env.setExitCode).toHaveBeenCalledWith(1);
        expect.soft(mockClient.image.generate).not.toHaveBeenCalled();
        expect.soft(writeFileSync).not.toHaveBeenCalled();
        expect.soft(env.stdout.output).toBe("");
        expect.soft(env.stderr.output).not.toContain("Generating image");
        expect.soft(env.stderr.output).not.toContain("Image saved");
        expect.soft(env.stderr.output).not.toContain("image(s)");
      });
    });

    it.each([
      { source: "default count", config: undefined, args: ["--output", "result.png"] },
      {
        source: "explicit count",
        config: undefined,
        args: ["--count", "1", "--output", "result.png"],
      },
      { source: "configured count", config: { count: 1, output: "result.png" }, args: [] },
      {
        source: "CLI count override",
        config: { count: 2, output: "result.png" },
        args: ["--count", "1"],
      },
    ])("should save one image with $source", async ({ config, args }) => {
      const mockClient = createMockClient({
        images: [{ b64Json: "Zmlyc3Q=" }],
        usage: { size: "1024x1024", quality: "standard" },
      });
      const env = createMockEnv(mockClient);
      const program = new Command();
      registerImageCommand(program, env, config);

      await program.parseAsync(["image", "A sunset", ...args], { from: "user" });

      expect(mockClient.image.generate).toHaveBeenCalledWith(
        expect.objectContaining({ n: 1, responseFormat: "b64_json" }),
      );
      expect(writeFileSync).toHaveBeenCalledWith("result.png", Buffer.from("first"));
      expect(env.stdout.output).toBe("");
      expect(env.stderr.output).toContain("Image saved to result.png");
      expect(env.setExitCode).not.toHaveBeenCalled();
    });

    it.each([
      { source: "CLI count", config: undefined, args: ["--count", "2"] },
      { source: "configured count", config: { count: 2 }, args: [] },
      { source: "CLI count override", config: { count: 1 }, args: ["--count", "2"] },
    ])("should output all image URLs with $source", async ({ config, args }) => {
      const mockClient = createMockClient({
        images: [
          { url: "https://example.com/first.png" },
          { url: "https://example.com/second.png" },
        ],
        usage: { size: "1024x1024", quality: "standard" },
      });
      const env = createMockEnv(mockClient);
      const program = new Command();
      registerImageCommand(program, env, config);

      await program.parseAsync(["image", "A sunset", ...args], { from: "user" });

      expect(mockClient.image.generate).toHaveBeenCalledWith(
        expect.objectContaining({ n: 2, responseFormat: "url" }),
      );
      expect(env.stdout.output).toBe(
        "https://example.com/first.png\nhttps://example.com/second.png\n",
      );
      expect(writeFileSync).not.toHaveBeenCalled();
      expect(env.stderr.output).toBe("");
      expect(env.setExitCode).not.toHaveBeenCalled();
    });

    it.each([
      { fileOutput: false, quiet: false },
      { fileOutput: false, quiet: true },
      { fileOutput: true, quiet: false },
      { fileOutput: true, quiet: true },
    ])("should report empty provider results with fileOutput=$fileOutput and quiet=$quiet", async ({
      fileOutput,
      quiet,
    }) => {
      const env = createMockEnv(
        createMockClient({
          images: [],
          usage: { size: "1024x1024", quality: "standard" },
        }),
        { stderrTTY: true },
      );
      const program = new Command();
      registerImageCommand(program, env);
      const args = ["image", "A sunset"];
      if (fileOutput) args.push("--output", "test-image.png");
      if (quiet) args.push("--quiet");

      await program.parseAsync(args, { from: "user" });

      expect(env.stderr.output).toMatch(/Error:.*provider returned no images/i);
      expect(env.setExitCode).toHaveBeenCalledWith(1);
      expect(env.stdout.output).toBe("");
      expect(writeFileSync).not.toHaveBeenCalled();
      expect(env.stderr.output).not.toContain("Image saved");
      expect(env.stderr.output).not.toContain("image(s)");
    });

    it("should preserve successful URL output", async () => {
      const env = createMockEnv(
        createMockClient({
          images: [{ url: "https://example.com/image.png" }],
          usage: { size: "1024x1024", quality: "standard" },
        }),
      );
      const program = new Command();
      registerImageCommand(program, env);

      await program.parseAsync(["image", "A sunset"], { from: "user" });

      expect(env.stdout.output).toBe("https://example.com/image.png\n");
      expect(env.stderr.output).toBe("");
      expect(env.setExitCode).not.toHaveBeenCalled();
    });

    it("should preserve successful image file writing", async () => {
      const env = createMockEnv(
        createMockClient({
          images: [{ b64Json: "SGVsbG8gV29ybGQ=" }],
          usage: { size: "1024x1024", quality: "standard" },
        }),
      );
      const program = new Command();
      registerImageCommand(program, env);

      await program.parseAsync(["image", "A sunset", "--output", "test-image.png"], {
        from: "user",
      });

      expect(writeFileSync).toHaveBeenCalledWith("test-image.png", Buffer.from("Hello World"));
      expect(env.stdout.output).toBe("");
      expect(env.stderr.output).toContain("Image saved to test-image.png");
      expect(env.setExitCode).not.toHaveBeenCalled();
    });
  });
});
