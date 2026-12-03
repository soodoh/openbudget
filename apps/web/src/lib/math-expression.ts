import { toMinorUnits } from "./currency";

export function parseMathExpression(input: string): number | null {
	const expression = input.replace(/[\s\p{Sc},]/gu, "");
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

export function evaluateMinorExpression(
	input: string,
	currency: string,
): number | null {
	const value = parseMathExpression(input);
	if (value === null) return null;
	const minor = toMinorUnits(value, currency);
	return Number.isSafeInteger(minor) ? minor || 0 : null;
}
