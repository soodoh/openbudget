import { isValidMinor } from "./contracts/common";
import { getMinorUnitExponent, toMinorUnits } from "./currency";

function normalizeExpression(input: string): string {
	return input.replace(/[\s\p{Sc},]/gu, "");
}

function parseNormalizedExpression(expression: string): number | null {
	let cursor = 0;
	const decimal = /(?:\d+(?:\.\d*)?|\.\d+)/y;

	function sum(depth: number): number {
		let value = product(depth);
		while (expression[cursor] === "+" || expression[cursor] === "-") {
			const operator = expression[cursor++];
			const right = product(depth);
			value = operator === "+" ? value + right : value - right;
			if (!Number.isFinite(value)) return Number.NaN;
		}
		return value;
	}

	function product(depth: number): number {
		let value = operand(depth);
		while (expression[cursor] === "*" || expression[cursor] === "/") {
			const operator = expression[cursor++];
			const right = operand(depth);
			value = operator === "*" ? value * right : value / right;
			if (!Number.isFinite(value)) return Number.NaN;
		}
		return value;
	}

	function operand(depth: number): number {
		let sign = 1;
		while (expression[cursor] === "+" || expression[cursor] === "-") {
			if (expression[cursor++] === "-") sign *= -1;
		}
		if (expression[cursor] === "(") {
			// Bound nesting so untrusted input cannot exhaust the call stack.
			if (depth >= 100) return Number.NaN;
			cursor++;
			const value = sum(depth + 1);
			return expression[cursor++] === ")" ? sign * value : Number.NaN;
		}
		decimal.lastIndex = cursor;
		const match = decimal.exec(expression);
		if (!match) return Number.NaN;
		cursor = decimal.lastIndex;
		const value = Number(match[0]);
		return Number.isFinite(value) ? sign * value : Number.NaN;
	}

	const value = sum(0);
	return cursor === expression.length && Number.isFinite(value) ? value : null;
}

export function parseMathExpression(input: string): number | null {
	return parseNormalizedExpression(normalizeExpression(input));
}

export function evaluateMinorExpression(
	input: string,
	currency: string,
): number | null {
	const expression = normalizeExpression(input);
	// Read fixed-point inputs without first converting to a floating-point major
	// amount. Near the safe integer limit that conversion can lose a minor unit.
	const literal = /^([+-]?)(\d+)(?:\.(\d*))?$/.exec(expression);
	if (literal) {
		const [, sign, whole, fraction = ""] = literal;
		const decimals = getMinorUnitExponent(currency);
		if (fraction.length <= decimals) {
			const minor = Number(`${sign}${whole}${fraction.padEnd(decimals, "0")}`);
			return isValidMinor(minor) ? minor || 0 : null;
		}
	}

	const value = parseNormalizedExpression(expression);
	if (value === null) return null;
	const minor = toMinorUnits(value, currency);
	return isValidMinor(minor) ? minor || 0 : null;
}
