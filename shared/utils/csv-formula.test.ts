import { CSVHelper } from "./csv";

describe("CSVHelper formula sanitization", () => {
  describe("sanitizeValue", () => {
    it("should escape a formula trigger after leading tabs or line breaks", () => {
      expect(CSVHelper.sanitizeValue("\t=1+1")).toBe("'\t=1+1");
      expect(CSVHelper.sanitizeValue("\n@SUM(1+1)")).toBe("'\n@SUM(1+1)");
      expect(CSVHelper.sanitizeValue("\r=1+1")).toBe("'\r=1+1");
      expect(CSVHelper.sanitizeValue("\t+1+1")).toBe("'\t+1+1");
      expect(CSVHelper.sanitizeValue("\n-1+1")).toBe("'\n-1+1");
      expect(CSVHelper.sanitizeValue("\t-1+1")).toBe("'\t-1+1");
      expect(CSVHelper.sanitizeValue("\n+1+1")).toBe("'\n+1+1");
      expect(CSVHelper.sanitizeValue("\r+1+1")).toBe("'\r+1+1");
      expect(CSVHelper.sanitizeValue("\r-1+1")).toBe("'\r-1+1");
      expect(CSVHelper.sanitizeValue("\t@SUM(1+1)")).toBe("'\t@SUM(1+1)");
      expect(CSVHelper.sanitizeValue("\n=1+1")).toBe("'\n=1+1");
      expect(CSVHelper.sanitizeValue("\t\r\n=1+1")).toBe("'\t\r\n=1+1");
    });

    it("should escape a direct formula trigger", () => {
      expect(CSVHelper.sanitizeValue("=1+1")).toBe("'=1+1");
      expect(CSVHelper.sanitizeValue("+1+1")).toBe("'+1+1");
      expect(CSVHelper.sanitizeValue("-1+1")).toBe("'-1+1");
      expect(CSVHelper.sanitizeValue("@SUM(1+1)")).toBe("'@SUM(1+1)");
    });

    it("should leave normal text unchanged", () => {
      expect(CSVHelper.sanitizeValue("Hello  World ")).toBe("Hello  World ");
      expect(CSVHelper.sanitizeValue("Hello\tWorld")).toBe("Hello\tWorld");
      expect(CSVHelper.sanitizeValue("Hello\nWorld")).toBe("Hello\nWorld");
      expect(CSVHelper.sanitizeValue("\tHello")).toBe("\tHello");
      expect(CSVHelper.sanitizeValue(" =1+1")).toBe(" =1+1");
      expect(CSVHelper.sanitizeValue("\t =1+1")).toBe("\t =1+1");
    });

    it("should leave an empty field empty", () => {
      expect(CSVHelper.sanitizeValue("")).toBe("");
    });
  });

  describe("escapeCSVField and convertToCSV", () => {
    it("should escape fields with commas, quotes, or line breaks", () => {
      expect(CSVHelper.escapeCSVField("Doe, John")).toBe('"Doe, John"');
      expect(CSVHelper.escapeCSVField('John "Johnny" Doe')).toBe(
        '"John ""Johnny"" Doe"'
      );
      expect(CSVHelper.escapeCSVField("John\nDoe")).toBe('"John\nDoe"');
      expect(CSVHelper.escapeCSVField("\t=1+1")).toBe("\t=1+1");
    });

    it("should sanitize formulas behind tabs or line breaks in CSV output", () => {
      const data = [
        {
          id: "1",
          name: "\t=1+1",
          email: "\n@SUM(1+1)",
        },
      ];
      const headers: (keyof (typeof data)[0])[] = ["id", "name", "email"];

      expect(CSVHelper.convertToCSV(data, headers)).toBe(
        "id,name,email\n1,'\t=1+1,\"'\n@SUM(1+1)\""
      );
    });

    it("should keep normal text and empty fields unchanged in CSV output", () => {
      const data = [
        { id: "1", name: "Hello  World ", email: "" },
        { id: "2", name: "Doe, John", email: 'John "Johnny" Doe' },
      ];
      const headers: (keyof (typeof data)[0])[] = ["id", "name", "email"];

      expect(CSVHelper.convertToCSV(data, headers)).toBe(
        'id,name,email\n1,Hello  World ,\n2,"Doe, John","John ""Johnny"" Doe"'
      );
    });
  });
});
